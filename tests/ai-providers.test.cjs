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

function extractMarkerJson(promptText, marker) {
  const index = promptText.indexOf(marker);
  assert.ok(index >= 0, `prompt must include ${marker} marker`);
  return JSON.parse(promptText.slice(index + marker.length));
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

function sampleDiscoveries(chunks, mode, titlePrefix) {
  const chunk = chunks[0];
  if (mode === 'invalid-quote') {
    return {
      candidates: [{
        chunkId: chunk.chunkId,
        quote: 'This altered quote does not exist anywhere in the extracted book.',
        title: 'Invalid passage',
        reason: 'Should be skipped by verbatim validation.',
        priority: 'essential',
      }],
    };
  }
  const exact1 = chunk.text.match(/An index helps locate matching rows\./)?.[0] || chunk.text.slice(0, Math.min(40, chunk.text.length));
  const candidates = [
    {
      chunkId: chunk.chunkId,
      quote: exact1,
      title: `${titlePrefix}: Index lookup basics`,
      reason: 'Core mechanism explaining why indexes accelerate selective lookups.',
      priority: 'essential',
    },
  ];
  if (mode === 'multi-candidate') {
    const extraQuotes = [
      'A B-tree index orders keys so range queries stay fast.',
      'Write-heavy tables pay a maintenance cost for every extra index.',
      'Composite indexes match leading columns in left-to-right order.',
    ];
    for (let i = 0; i < extraQuotes.length; i++) {
      const targetChunk = chunks.find(item => item.text.includes(extraQuotes[i])) || chunk;
      const quote = targetChunk.text.includes(extraQuotes[i])
        ? extraQuotes[i]
        : targetChunk.text.slice(i * 22, i * 22 + 22);
      if (quote.length >= 20 && quote !== exact1) {
        candidates.push({
          chunkId: targetChunk.chunkId,
          quote,
          title: `${titlePrefix}: Idea ${i + 2}`,
          reason: `Supporting indexing principle ${i + 2}.`,
          priority: i === 2 ? 'optional' : 'useful',
        });
      }
    }
  } else {
    const secondChunk = chunks[1] ?? chunk;
    const alt = secondChunk.text.match(/Finding rows/) ? secondChunk.text.slice(0, Math.min(35, secondChunk.text.length)) : '';
    if (alt.length >= 20 && alt !== exact1 && secondChunk.text.indexOf(alt) === secondChunk.text.lastIndexOf(alt)) {
      candidates.push({
        chunkId: secondChunk.chunkId,
        quote: alt,
        title: `${titlePrefix}: Secondary passage`,
        reason: 'Optional secondary detail for toggling tests.',
        priority: 'optional',
      });
    }
  }
  return { candidates };
}

function sampleRankings(payload) {
  const list = payload.candidates ?? [];
  return {
    rankings: list.map((item, idx) => ({
      discoveryId: item.discoveryId,
      priority: idx === 0 ? 'essential' : idx === list.length - 1 ? 'optional' : 'useful',
      duplicate: idx === list.length - 1,
      reason: idx === list.length - 1 ? 'Overlaps with an earlier essential idea.' : item.reason,
    })),
  };
}

function sampleMaterials(payload, titlePrefix) {
  return {
    items: (payload.ideas ?? []).map(idea => ({
      discoveryId: idea.discoveryId,
      unsupported: false,
      material: {
        title: `${titlePrefix}: ${idea.title}`.slice(0, 180),
        question: `What does "${idea.title}" help a query or engineer decide?`,
        answer: 'It clarifies the tradeoff grounded directly in the verified passage.',
        prompt: `Applying "${idea.title}" to a large table lookup, what is the strongest choice?`,
        choices: [
          { id: 'a', text: 'Use a targeted index aligned with the query predicate.' },
          { id: 'b', text: 'Scan every row unconditionally on every request.' },
        ],
        correctChoice: 'a',
        explanation: 'A targeted index avoids full-table scans while keeping maintenance bounded.',
      },
    })),
  };
}

function routePromptResponse(promptText, mode, titlePrefix) {
  if (promptText.startsWith('BOOK SAMPLE:\n')) {
    return titlePrefix === 'Gemini'
      ? { preset: 'deep', complexity: 'dense_academic', reason: 'Sample excerpts discuss query planner tradeoffs and index maintenance mechanics.' }
      : { preset: 'balanced', complexity: 'intermediate', reason: 'Sample excerpts focus on practical indexing decisions.' };
  }
  if (promptText.startsWith('DISCOVERY SOURCE DATA:\n')) {
    const payload = extractMarkerJson(promptText, 'DISCOVERY SOURCE DATA:\n');
    return sampleDiscoveries(payload.chunks, mode, titlePrefix);
  }
  if (promptText.startsWith('DISCOVERY CANDIDATES:\n')) {
    const payload = extractMarkerJson(promptText, 'DISCOVERY CANDIDATES:\n');
    return sampleRankings(payload);
  }
  if (promptText.startsWith('SELECTED IDEAS:\n')) {
    const payload = extractMarkerJson(promptText, 'SELECTED IDEAS:\n');
    return sampleMaterials(payload, titlePrefix);
  }
  const payload = extractMarkerJson(promptText, 'SOURCE DATA:\n');
  return sampleSuggestions(payload.chunks[0], mode, titlePrefix);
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
    const jsonText = JSON.stringify(routePromptResponse(inputText, mode, 'Gemini'));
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
    const jsonText = JSON.stringify(routePromptResponse(userText, mode, 'Claude'));
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      id: 'msg_fixture_1',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: jsonText }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 120, output_tokens: 180 },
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
  const forbidden = new Set(['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum']);
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    for (const key of Object.keys(node)) {
      assert.equal(forbidden.has(key), false, `Anthropic JSON schema must not include unsupported keyword "${key}"`);
      walk(node[key]);
    }
  }
  walk(schema);
}

test('direct Gemini API, direct Claude API (2-stage tiered & single), and optional n8n fallback work end-to-end without leaking secrets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'commonplace-ai-providers-'));
  const dbPath = join(dir, 'study.db');
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const gemini = await startGeminiFixture();
  const claude = await startClaudeFixture();
  const n8n = await startN8nFixture();

  const env = {
    ...process.env,
    DATABASE_URL: `file:${dbPath}`,
    COMMONPLACE_DIST_DIR: '.next-ai-provider-tests',
    NEXT_TELEMETRY_DISABLED: '1',
    GEMINI_API_KEY: gemini.apiKey,
    GEMINI_API_BASE_URL: gemini.baseUrl,
    ANTHROPIC_API_KEY: claude.apiKey,
    ANTHROPIC_API_BASE_URL: claude.baseUrl,
    N8N_WEBHOOK_URL: n8n.url,
    N8N_WEBHOOK_TOKEN: n8n.token,
    N8N_AI_PROVIDER: 'Local n8n fallback',
    AI_PROVIDER: '',
    GEMINI_MODEL: '',
    ANTHROPIC_MODEL: '',
  };

  const migrate = spawnSync(process.execPath, ['scripts/prepare-db.cjs'], { env, stdio: 'pipe' });
  assert.equal(migrate.status, 0, migrate.stderr?.toString() || migrate.stdout?.toString());

  const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(port)], { env, stdio: 'pipe' });
  const logs = [];
  server.stdout.on('data', chunk => logs.push(chunk.toString()));
  server.stderr.on('data', chunk => logs.push(chunk.toString()));

  async function waitReady() {
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(`${origin}/api/ai/config`)).ok) return; } catch { /* wait for server */ }
      await delay(500);
    }
    throw new Error(`Test server did not start\n${logs.join('')}`);
  }
  async function send(path, method, body) {
    return fetch(`${origin}${path}`, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

    // Preview returns both legacy single-stage fields and tiered estimates.
    const preview = await (await fetch(`${origin}/api/ai/preview?bookId=${bookId}`)).json();
    assert.ok(preview.totalChunks >= 1);
    assert.ok(preview.tiered.discoveryCallsTotal >= 1);
    assert.equal(preview.tiered.ideasPerCall, 2);
    assert.equal(preview.tiered.ideasPerStep, 24);

    // 2. Default direct provider (Gemini) runs 2-stage tiered workflow: Stage 1 fast discovery + cross-book ranking.
    gemini.setMode('multi-candidate');
    let res = await send('/api/ai/runs', 'POST', { bookId, consent: true });
    assert.equal(res.status, 202);
    const geminiRunId = (await res.json()).id;
    let ai = await waitForAi(geminiRunId);
    assert.equal(ai.run.mode, 'tiered');
    assert.equal(ai.run.stage, 'curating');
    assert.equal(ai.run.status, 'paused', ai.run.error);
    assert.ok(ai.discoveries.length >= 1);
    assert.equal(ai.items.length, 0, 'Stage 1 discovery must not create drafts before Stage 2');
    assert.equal(gemini.calls[0].body.model, 'gemini-3.5-flash-lite', 'Stage 1 always uses fast tier');
    assert.equal(gemini.calls[0].body.store, false);
    assert.equal(gemini.calls[0].body.response_format.mime_type, 'application/json');

    // Curate selection via PATCH /api/ai/runs/[id]/discoveries
    const firstDisc = ai.discoveries[0];
    assert.equal((await send(`/api/ai/runs/${geminiRunId}/discoveries`, 'PATCH', { action: 'toggle', discoveryId: 'missing-id', selected: false })).status, 404);
    let patchRes = await send(`/api/ai/runs/${geminiRunId}/discoveries`, 'PATCH', { action: 'preset', preset: 'none' });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).selectedCount, 0);
    // Stage 2 must reject when zero ideas are selected
    assert.equal((await send(`/api/ai/runs/${geminiRunId}`, 'POST', { action: 'generate', consent: true, provider: 'gemini', preset: 'deep' })).status, 409);
    // Select first idea and run Stage 2 with Deep academic preset (gemini-4-carbon)
    patchRes = await send(`/api/ai/runs/${geminiRunId}/discoveries`, 'PATCH', { action: 'toggle', discoveryId: firstDisc.id, selected: true });
    assert.equal(patchRes.status, 200);
    res = await send(`/api/ai/runs/${geminiRunId}`, 'POST', { action: 'generate', consent: true, provider: 'gemini', preset: 'deep' });
    assert.equal(res.status, 200);
    ai = await waitForAi(geminiRunId);
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.equal(ai.run.stage, 'completed');
    assert.equal(ai.items.length, 1);
    assert.equal(ai.items[0].discoveryId, firstDisc.id);
    assert.equal(ai.items[0].quote, firstDisc.quote);
    assert.equal(gemini.calls.at(-1).body.model, 'gemini-4-carbon');
    assert.equal(gemini.calls.at(-1).body.input.startsWith('SELECTED IDEAS:\n'), true);

    // 3. Explicit Claude 2-stage tiered run: fast haiku Stage 1 (with >3 candidates to trigger Stage 1b ranking) -> deep opus Stage 2, checking Anthropic schemas.
    claude.setMode('multi-candidate');
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'claude' });
    assert.equal(res.status, 202);
    const claudeRunId = (await res.json()).id;
    ai = await waitForAi(claudeRunId);
    assert.equal(ai.run.mode, 'tiered');
    assert.equal(ai.run.stage, 'curating');
    assert.equal(ai.run.status, 'paused', ai.run.error);
    assert.equal(claude.calls[0].url, '/v1/messages');
    assert.equal(claude.calls[0].body.model, 'claude-haiku-5-5');
    assert.equal(claude.calls[0].body.output_config.format.type, 'json_schema');
    assertNoUnsupportedAnthropicKeywords(claude.calls[0].body.output_config.format.schema);
    if (ai.discoveries.length >= 4) {
      const rankCall = claude.calls.find(call => call.body.messages?.[0]?.content?.startsWith('DISCOVERY CANDIDATES:\n'));
      assert.ok(rankCall, 'Stage 1b ranking should run when >= 4 discoveries are found');
      assert.equal(rankCall.body.model, 'claude-haiku-5-5');
      assertNoUnsupportedAnthropicKeywords(rankCall.body.output_config.format.schema);
      assert.equal(ai.discoveries[0].rank, 1);
      assert.equal(ai.discoveries.at(-1).selected, false, 'Duplicate candidate should be unselected by ranking');
    }

    // Generate Stage 2 with Claude Deep academic preset (claude-opus-5-5)
    res = await send(`/api/ai/runs/${claudeRunId}`, 'POST', { action: 'generate', consent: true, provider: 'claude', preset: 'deep' });
    assert.equal(res.status, 200);
    ai = await waitForAi(claudeRunId);
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.ok(ai.items.length >= 1);
    const stage2Call = claude.calls.at(-1);
    assert.equal(stage2Call.body.model, 'claude-opus-5-5');
    assert.equal(stage2Call.body.output_config.format.type, 'json_schema');
    assertNoUnsupportedAnthropicKeywords(stage2Call.body.output_config.format.schema);

    // Approve Claude Stage 2 draft and verify it enters Practice & Review.
    const draft = ai.items[0];
    const material = Object.fromEntries(['title', 'question', 'answer', 'prompt', 'choices', 'correctChoice', 'explanation'].map(key => [key, draft[key]]));
    const approveRes = await send(`/api/ai/suggestions/${draft.id}`, 'POST', { reviewed: true, material });
    assert.equal(approveRes.status, 200);
    const { materialId } = await approveRes.json();
    const studyState = await (await fetch(`${origin}/api/study`)).json();
    assert.equal(studyState.cards.some(card => card.id === `book-review:${materialId}`), true);

    // Book reading guide surfaces ALL discoveries from the latest AI run (including unselected & accepted flags).
    const guideRes = await fetch(`${origin}/api/books/${bookId}/guide`);
    assert.equal(guideRes.status, 200);
    const guide = await guideRes.json();
    assert.equal(guide.runId, claudeRunId);
    assert.ok(guide.items.length >= ai.discoveries.length);
    const acceptedGuideItem = guide.items.find(item => item.materialId === materialId);
    assert.ok(acceptedGuideItem && acceptedGuideItem.accepted === true && acceptedGuideItem.priority === 'essential');
    assert.equal(guide.items.some(item => item.source === 'discovery' && item.selected === false), true);
    assert.equal((await fetch(`${origin}/api/books/00000000-0000-4000-8000-000000000000/guide`)).status, 404);

    // 4. Explicit single-stage mode still works on Gemini and n8n fallback stays single-stage.
    gemini.setMode('valid');
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'gemini', preset: 'deep', mode: 'single' });
    assert.equal(res.status, 202);
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.mode, 'single');
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.equal(ai.items.length, 1);
    assert.equal(gemini.calls.at(-1).body.model, 'gemini-4-carbon');

    assert.equal((await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'n8n', mode: 'tiered' })).status, 400);
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'n8n' });
    assert.equal(res.status, 202);
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.mode, 'single');
    assert.equal(ai.run.status, 'completed', ai.run.error);
    assert.equal(n8n.calls.length, 1);

    // 5. Altered quotes are rejected in Stage 1, and provider failures never silently retry.
    gemini.setMode('invalid-quote');
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'gemini' });
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.discoveries.length, 0);
    assert.equal(ai.run.skipped, 1);

    claude.setMode('error');
    const claudeCallsBefore = claude.calls.length;
    res = await send('/api/ai/runs', 'POST', { bookId, consent: true, provider: 'claude' });
    ai = await waitForAi((await res.json()).id);
    assert.equal(ai.run.status, 'failed');
    assert.equal(claude.calls.length, claudeCallsBefore + 1, 'provider errors must not silently retry');
    assert.equal(ai.run.error.includes(claude.apiKey), false, 'error message must never leak API key');
    const guideAfterFail = await (await fetch(`${origin}/api/books/${bookId}/guide`)).json();
    assert.ok(guideAfterFail.runId && guideAfterFail.items.length >= 1, 'empty or failed runs must not erase existing reading guide');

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
