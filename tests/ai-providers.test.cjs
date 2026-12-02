const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { startN8nFixture } = require('./helpers/n8n.cjs');

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function extractFirstChunk(promptText) {
  const marker = 'SOURCE DATA:\n';
  const index = promptText.indexOf(marker);
  assert.ok(index >= 0, 'prompt must include SOURCE DATA marker');
  const payload = JSON.parse(promptText.slice(index + marker.length));
  return payload.chunks[0];
}

function sampleSuggestions(chunk, mode, titlePrefix) {
  const exact = chunk.text.match(/An index helps locate matching rows\./)?.[0] || chunk.text.slice(0, Math.min(80, chunk.text.length));
  const quote = mode === 'invalid-quote' ? 'This quote does not appear in the book text at all.' : exact;
  return {
    suggestions: [{
      chunkId: chunk.chunkId,
      quote,
      reason: `${titlePrefix} explains how indexes reduce full table scans.`,
      material: {
        title: `${titlePrefix}: Finding rows efficiently`,
        question: 'What does an index help a query avoid?',
        answer: 'Scanning every row in a table when only a small subset matches.',
        prompt: 'A table has millions of rows and queries look up one customer_id. What helps?',
        choices: [
          { id: 'a', text: 'Create a targeted index on customer_id.' },
          { id: 'b', text: 'Remove all constraints from the table.' },
        ],
        correctChoice: 'a',
        explanation: 'An index on customer_id lets the planner locate matching rows without scanning every row.',
      },
    }],
  };
}

async function startGeminiFixture() {
  const apiKey = 'gemini-fixture-secret-key-do-not-leak';
  const calls = [];
  let mode = 'valid';
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    calls.push({ method: request.method, url: request.url, headers: request.headers, body });
    if (request.headers['x-goog-api-key'] !== apiKey) {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'Unauthorized' } }));
      return;
    }
    if (mode === 'error') {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'Upstream failure' } }));
      return;
    }
    const inputText = typeof body.input === 'string' ? body.input : '';
    const jsonText = inputText.startsWith('BOOK SAMPLE:\n')
      ? JSON.stringify({ preset: 'deep', complexity: 'dense_academic', reason: 'Sample excerpts discuss query planner tradeoffs and index maintenance mechanics.' })
      : JSON.stringify(sampleSuggestions(extractFirstChunk(inputText), mode, 'Gemini'));
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      id: 'interaction-fixture-1',
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: jsonText }] }],
    }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    apiKey,
    calls,
    setMode(next) { mode = next; },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

async function startClaudeFixture() {
  const apiKey = 'anthropic-fixture-secret-key-do-not-leak';
  const calls = [];
  let mode = 'valid';
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    calls.push({ method: request.method, url: request.url, headers: request.headers, body });
    if (request.headers.authorization !== `Bearer ${apiKey}` && request.headers['x-api-key'] !== apiKey) {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'Invalid key' } }));
      return;
    }
    if (mode === 'error') {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Server error' } }));
      return;
    }
    const userText = body.messages?.[0]?.content ?? '';
    const jsonText = userText.startsWith('BOOK SAMPLE:\n')
      ? JSON.stringify({ preset: 'balanced', complexity: 'intermediate', reason: 'Sample excerpts focus on practical indexing decisions.' })
      : JSON.stringify(sampleSuggestions(extractFirstChunk(userText), mode, 'Claude'));
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      id: 'msg_fixture_1',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: jsonText }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 100 },
    }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    apiKey,
    calls,
    setMode(next) { mode = next; },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

function assertNoUnsupportedAnthropicKeywords(schema) {
  const banned = new Set(['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum']);
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'object') assert.equal(node.additionalProperties, false, 'every object schema must set additionalProperties: false');
    for (const [key, value] of Object.entries(node)) {
      assert.equal(banned.has(key), false, `schema must not include Anthropic-unsupported keyword "${key}"`);
      if (value && typeof value === 'object') walk(value);
    }
  }
  walk(schema);
}

test('direct Gemini API, direct Claude API, and optional n8n fallback work end-to-end without leaking secrets', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'commonplace-ai-providers-'));
  const dbPath = join(dir, 'test.db');
  const gemini = await startGeminiFixture();
  const claude = await startClaudeFixture();
  const n8n = await startN8nFixture();
  const env = {
    ...process.env,
    DATABASE_URL: `file:${dbPath}`,
    NEXT_TELEMETRY_DISABLED: '1',
    COMMONPLACE_DIST_DIR: '.next-ai-provider-tests',
    GEMINI_API_KEY: gemini.apiKey,
    GEMINI_API_BASE_URL: gemini.baseUrl,
    GEMINI_MODEL: 'gemini-4-hydrogen',
    ANTHROPIC_API_KEY: claude.apiKey,
    ANTHROPIC_API_BASE_URL: claude.baseUrl,
    ANTHROPIC_MODEL: 'claude-sonnet-5-5',
    AI_PROVIDER: '',
    N8N_WEBHOOK_URL: n8n.url,
    N8N_WEBHOOK_TOKEN: n8n.token,
    N8N_AI_PROVIDER: 'Optional n8n fallback',
  };
  const migrate = spawnSync(process.execPath, [join(__dirname, '../scripts/prepare-db.cjs')], { env, encoding: 'utf8' });
  assert.equal(migrate.status, 0, migrate.stderr);
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(port)], { env, stdio: 'ignore' });

  async function waitReady() {
    for (let i = 0; i < 120; i++) {
      try { const res = await fetch(`${origin}/api/study`); if (res.ok) return; } catch { /* wait */ }
      if (server.exitCode !== null) throw new Error('Test server exited');
      await delay(500);
    }
    throw new Error('Test server did not start');
  }
  async function send(url, method, body) {
    return fetch(`${origin}${url}`, { method, headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
  }
  async function waitForAi(id) {
    for (let i = 0; i < 160; i++) {
      const page = await (await fetch(`${origin}/api/ai/runs/${id}`)).json();
      if (page.run?.status !== 'running') return page;
      await delay(50);
    }
    throw new Error('AI run did not finish');
  }

  try {
    await waitReady();

    // 1. Config reports all three providers with presets and classifier models, defaults to Gemini, and never leaks secrets.
    const config = await (await fetch(`${origin}/api/ai/config`)).json();
    assert.equal(config.configured, true);
    assert.equal(config.defaultProvider, 'gemini');
    assert.deepEqual(config.providers.map(item => item.id), ['gemini', 'claude', 'n8n']);
    assert.deepEqual(config.providers[0].presets.map(item => item.id), ['fast', 'balanced', 'deep']);
    assert.equal(config.providers[0].classifierModel, 'gemini-3.5-flash-lite');
    assert.deepEqual(config.providers[1].presets.map(item => item.id), ['fast', 'balanced', 'deep']);
    assert.equal(config.providers[1].classifierModel, 'claude-haiku-5-5');
    assert.deepEqual(config.providers[2].presets, []);
    assert.equal(config.providers[2].classifierModel, null);
    const serialized = JSON.stringify(config);
    assert.equal(serialized.includes(gemini.apiKey), false);
    assert.equal(serialized.includes(claude.apiKey), false);
    assert.equal(serialized.includes(n8n.token), false);

    // Import an authored fixture EPUB.
    const form = new FormData();
    form.append('file', new Blob([readFileSync(join(__dirname, 'fixtures/indexes.epub'))]), 'indexes.epub');
    form.append('title', 'Indexing Fixture');
    form.append('author', 'Commonplace');
    const uploadRes = await fetch(`${origin}/api/books`, { method: 'POST', headers: { Origin: origin }, body: form });
    assert.equal(uploadRes.status, 202);
    const { id: bookId } = await uploadRes.json();
    for (let i = 0; i < 120; i++) {
      const books = await (await fetch(`${origin}/api/books`)).json();
      const book = books.find(item => item.id === bookId);
      if (book?.status === 'ready') break;
      await delay(250);
    }

    // 2. Default provider (Gemini) uses Interactions API with store: false and structured JSON schema.
    let res = await send('/api/ai/runs', 'POST', { bookId, consent: true });
    assert.equal(res.status, 202);
    let ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.equal(ai.items.length, 1);
    assert.equal(ai.items[0].title, 'Gemini: Finding rows efficiently');
    assert.equal(gemini.calls.length, 1);
    assert.equal(gemini.calls[0].body.model, 'gemini-4-hydrogen');
    assert.equal(gemini.calls[0].body.store, false);
    assert.equal(gemini.calls[0].body.response_format.mime_type, 'application/json');

    // Gemini Deep academic preset switches to gemini-4-carbon.
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'gemini', preset: 'deep' });
    assert.equal(res.status, 202);
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.equal(gemini.calls.at(-1).body.model, 'gemini-4-carbon');

    // 3. Explicit Claude provider with Deep academic preset uses claude-opus-5-5 and Anthropic-compatible json_schema output_config.
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'claude', preset: 'deep' });
    assert.equal(res.status, 202);
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.equal(ai.items.length, 1);
    assert.equal(ai.items[0].title, 'Claude: Finding rows efficiently');
    assert.equal(claude.calls.length, 1);
    assert.equal(claude.calls[0].url, '/v1/messages');
    assert.equal(claude.calls[0].body.model, 'claude-opus-5-5');
    assert.equal(claude.calls[0].body.output_config.format.type, 'json_schema');
    assertNoUnsupportedAnthropicKeywords(claude.calls[0].body.output_config.format.schema);

    // Approve Claude draft and verify it enters Practice & Review.
    const draft = ai.items[0];
    const material = Object.fromEntries(['title', 'question', 'answer', 'prompt', 'choices', 'correctChoice', 'explanation'].map(key => [key, draft[key]]));
    const approveRes = await send(`/api/ai/suggestions/${draft.id}`, 'POST', { reviewed: true, material });
    assert.equal(approveRes.status, 200);
    const { materialId } = await approveRes.json();
    const studyState = await (await fetch(`${origin}/api/study`)).json();
    assert.equal(studyState.cards.some(card => card.id === `book-review:${materialId}`), true);

    // 4. Explicit n8n fallback still works when direct APIs are configured.
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'n8n' });
    assert.equal(res.status, 202);
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.equal(n8n.calls.length, 1);

    // 5. Altered quotes are rejected, and provider failures never silently retry.
    gemini.setMode('invalid-quote');
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'gemini' });
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.items.length, 0);
    assert.equal(ai.run.skipped, 1);

    claude.setMode('error');
    const claudeCallsBefore = claude.calls.length;
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'claude' });
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.status, 'failed');
    assert.equal(claude.calls.length, claudeCallsBefore + 1, 'provider errors must not silently retry');
    assert.equal(ai.run.error.includes(claude.apiKey), false, 'error message must never leak API key');
    // 6. Cheap-model preset recommender enforces consent, uses fast tier, respects Anthropic schema rules, and never retries on error.
    assert.equal((await send('/api/ai/recommend', 'POST', { bookId, provider: 'gemini', consent: false })).status, 400);
    assert.equal((await send('/api/ai/recommend', 'POST', { bookId, provider: 'n8n', consent: true })).status, 400);
    gemini.setMode('valid');
    res = await send('/api/ai/recommend', 'POST', { bookId, provider: 'gemini', consent: true });
    assert.equal(res.status, 200);
    const geminiRec = await res.json();
    assert.equal(geminiRec.classifierModel, 'gemini-3.5-flash-lite');
    assert.equal(geminiRec.preset, 'deep');
    assert.equal(geminiRec.recommendedModel, 'gemini-4-carbon');
    assert.equal(geminiRec.complexity, 'dense_academic');
    assert.ok(geminiRec.sampledChars > 0 && geminiRec.sampledChars <= 4500);
    assert.equal(gemini.calls.at(-1).body.model, 'gemini-3.5-flash-lite');
    assert.equal(gemini.calls.at(-1).body.store, false);

    claude.setMode('valid');
    res = await send('/api/ai/recommend', 'POST', { bookId, provider: 'claude', consent: true });
    assert.equal(res.status, 200);
    const claudeRec = await res.json();
    assert.equal(claudeRec.classifierModel, 'claude-haiku-5-5');
    assert.equal(claudeRec.preset, 'balanced');
    assert.equal(claudeRec.recommendedModel, 'claude-sonnet-5-5');
    assert.equal(claude.calls.at(-1).body.model, 'claude-haiku-5-5');
    assertNoUnsupportedAnthropicKeywords(claude.calls.at(-1).body.output_config.format.schema);

    claude.setMode('error');
    const recCallsBefore = claude.calls.length;
    res = await send('/api/ai/recommend', 'POST', { bookId, provider: 'claude', consent: true });
    assert.equal(res.status, 502);
    assert.equal(claude.calls.length, recCallsBefore + 1, 'recommendation failures must not silently retry');
  } finally {
    if (server.exitCode === null) {
      const exited = new Promise(resolve => server.once('exit', resolve));
      server.kill('SIGTERM');
      await exited;
    }
    await gemini.close();
    await claude.close();
    await n8n.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
