import { db } from '../db';
import { InputError } from '../local-api';
import { generationConfig } from './config';
import {
  batchResponseSchema,
  discoveryCandidateSchema,
  discoveryMaterialItemSchema,
  discoveryRankingItemSchema,
  generationLimits,
  suggestionSchema,
  type AiPresetId,
  type AiProviderId,
  type AiWorkflowMode,
  type DiscoveryPriority,
  type GenerationBatch,
} from './contracts';
import {
  ProviderError,
  requestBatchSuggestions,
  requestDiscoveryBatch,
  requestDiscoveryRanking,
  requestMaterialsForDiscoveries,
  type SelectedDiscoveryContext,
} from './providers';
import { bookChunks, extractDiscoveryContext, locateQuote } from './sources';

type GenerationJobs = { active: Map<string, AbortController>; recovery?: Promise<void> };
const globalJobs = globalThis as typeof globalThis & { generationJobs?: GenerationJobs };
const jobs: GenerationJobs = globalJobs.generationJobs ??= { active: new Map<string, AbortController>() };

export async function recoverGeneration() {
  if (!jobs.recovery) {
    jobs.recovery = db.aiRun
      .updateMany({ where: { status: 'running' }, data: { status: 'paused', error: 'The server restarted. Continue from the last completed step.' } })
      .then(() => {})
      .catch(error => { jobs.recovery = undefined; throw error; });
  }
  await jobs.recovery;
}

const priorityOrder: Record<string, number> = { essential: 0, useful: 1, optional: 2 };

export function sortDiscoveries<T extends { priority: string; rank: number; start: number; unit: { ordinal?: number } }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aRanked = a.rank > 0 ? 0 : 1;
    const bRanked = b.rank > 0 ? 0 : 1;
    if (aRanked !== bRanked) return aRanked - bRanked;
    if (a.rank !== b.rank) return a.rank - b.rank;
    const pDiff = (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9);
    if (pDiff !== 0) return pDiff;
    const uDiff = (a.unit.ordinal ?? 0) - (b.unit.ordinal ?? 0);
    if (uDiff !== 0) return uDiff;
    return a.start - b.start;
  });
}

function runSingleStageLoop(
  runId: string,
  book: { id: string; title: string; author: string },
  chunks: ReturnType<typeof bookChunks>,
  startChunk: number,
  config: NonNullable<ReturnType<typeof generationConfig>>,
  controller: AbortController,
) {
  const end = Math.min(chunks.length, startChunk + generationLimits.segmentChunks);
  void (async () => {
    try {
      for (let at = startChunk; at < end; at += generationLimits.batchChunks) {
        if (controller.signal.aborted) break;
        const batch: GenerationBatch = {
          version: 1,
          runId,
          batchId: `${runId}:${at}`,
          topic: 'Valuable concepts from this book',
          book: { title: book.title, author: book.author },
          chunks: chunks.slice(at, Math.min(at + generationLimits.batchChunks, end)),
        };
        const rawResponse = await requestBatchSuggestions(config, batch, controller.signal);
        const parsed = batchResponseSchema.safeParse(rawResponse);
        if (!parsed.success || parsed.data.runId !== runId || parsed.data.batchId !== batch.batchId) {
          throw new ProviderError(config.id === 'n8n' ? 'n8n returned data for the wrong batch or an invalid response.' : 'The AI provider returned an invalid structured response.');
        }
        if (controller.signal.aborted) break;
        await db.$transaction(async tx => {
          const stillRunning = await tx.aiRun.findFirst({ where: { id: runId, status: 'running' } });
          if (!stillRunning) return;
          let skipped = 0;
          for (const raw of parsed.data.suggestions) {
            const candidate = suggestionSchema.safeParse(raw);
            if (!candidate.success) { skipped++; continue; }
            const value = candidate.data;
            const chunk = batch.chunks.find(item => item.id === value.chunkId);
            const range = chunk ? locateQuote(chunk, value.quote) : null;
            if (!chunk || !range || await tx.aiSuggestion.count({ where: { runId } }) >= generationLimits.drafts) { skipped++; continue; }
            const unit = await tx.textUnit.findUnique({ where: { id: chunk.unitId } });
            if (!unit || unit.bookId !== book.id || unit.text.slice(range.start, range.end) !== value.quote) { skipped++; continue; }
            if (await tx.aiSuggestion.findFirst({ where: { runId, unitId: chunk.unitId, start: range.start, end: range.end } })) continue;
            await tx.aiSuggestion.create({
              data: {
                runId,
                unitId: chunk.unitId,
                ...range,
                quote: value.quote,
                reason: value.reason,
                timeSensitive: false,
                freshnessNote: 'Freshness not checked; based on the book content.',
                ...value.material,
              },
            });
          }
          await tx.aiRun.update({ where: { id: runId }, data: { nextChunk: at + batch.chunks.length, completed: { increment: 1 }, skipped: { increment: skipped } } });
        }, { timeout: 15_000 });
      }
      const done = end >= chunks.length && !controller.signal.aborted;
      await db.aiRun.updateMany({
        where: { id: runId, status: 'running' },
        data: { status: done ? 'completed' : 'paused', stage: done ? 'completed' : 'single' },
      });
    } catch (error) {
      await db.aiRun.updateMany({
        where: { id: runId, status: 'running' },
        data: {
          status: controller.signal.aborted ? 'paused' : 'failed',
          error: controller.signal.aborted
            ? 'Paused. The current model call may still finish at the provider.'
            : (error instanceof ProviderError ? error.message : 'The AI request did not finish. Check your provider settings, then continue from the last completed batch.'),
        },
      }).catch(() => {});
    } finally {
      jobs.active.delete(runId);
    }
  })();
}

function runTieredDiscoveryLoop(
  runId: string,
  book: { id: string; title: string; author: string },
  chunks: ReturnType<typeof bookChunks>,
  startChunk: number,
  fastConfig: Extract<NonNullable<ReturnType<typeof generationConfig>>, { id: 'gemini' | 'claude' }>,
  controller: AbortController,
) {
  const end = Math.min(chunks.length, startChunk + generationLimits.discoverySegmentChunks);
  void (async () => {
    try {
      for (let at = startChunk; at < end; at += generationLimits.discoveryBatchChunks) {
        if (controller.signal.aborted) break;
        const batchChunks = chunks.slice(at, Math.min(at + generationLimits.discoveryBatchChunks, end));
        const rawCandidates = await requestDiscoveryBatch(fastConfig, { title: book.title, author: book.author }, batchChunks, controller.signal);
        if (controller.signal.aborted) break;
        await db.$transaction(async tx => {
          const stillRunning = await tx.aiRun.findFirst({ where: { id: runId, status: 'running' } });
          if (!stillRunning) return;
          let skipped = 0;
          for (const raw of rawCandidates.slice(0, generationLimits.discoveryCandidatesPerBatch)) {
            const candidate = discoveryCandidateSchema.safeParse(raw);
            if (!candidate.success) { skipped++; continue; }
            const value = candidate.data;
            const chunk = batchChunks.find(item => item.id === value.chunkId);
            const range = chunk ? locateQuote(chunk, value.quote) : null;
            if (!chunk || !range || await tx.aiDiscovery.count({ where: { runId } }) >= generationLimits.maxDiscoveries) { skipped++; continue; }
            const unit = await tx.textUnit.findUnique({ where: { id: chunk.unitId } });
            if (!unit || unit.bookId !== book.id || unit.text.slice(range.start, range.end) !== value.quote) { skipped++; continue; }
            if (await tx.aiDiscovery.findFirst({ where: { runId, unitId: chunk.unitId, start: range.start, end: range.end } })) continue;
            await tx.aiDiscovery.create({
              data: {
                runId,
                unitId: chunk.unitId,
                ...range,
                quote: value.quote,
                title: value.title,
                reason: value.reason,
                priority: value.priority,
                selected: value.priority !== 'optional',
              },
            });
          }
          await tx.aiRun.update({ where: { id: runId }, data: { nextChunk: at + batchChunks.length, completed: { increment: 1 }, skipped: { increment: skipped } } });
        }, { timeout: 15_000 });
      }

      if (controller.signal.aborted) {
        await db.aiRun.updateMany({ where: { id: runId, status: 'running' }, data: { status: 'paused', stage: 'discovering' } });
        return;
      }

      if (end >= chunks.length) {
        let rankingNote: string | null = null;
        const discovered = await db.aiDiscovery.findMany({
          where: { runId },
          include: { unit: { select: { location: true, ordinal: true } } },
        });
        if (discovered.length >= generationLimits.rankingMinDiscoveries) {
          try {
            const ordered = sortDiscoveries(discovered);
            const rawRankings = await requestDiscoveryRanking(
              fastConfig,
              { title: book.title, author: book.author },
              ordered.map(item => ({
                discoveryId: item.id,
                location: item.unit.location,
                title: item.title,
                reason: item.reason,
                priority: item.priority as DiscoveryPriority,
              })),
              controller.signal,
            );
            if (!controller.signal.aborted) {
              const validIds = new Set(ordered.map(item => item.id));
              const seen = new Set<string>();
              const parsedRankings: { id: string; priority: DiscoveryPriority; duplicate: boolean; reason?: string }[] = [];
              for (const raw of rawRankings) {
                const parsed = discoveryRankingItemSchema.safeParse(raw);
                if (!parsed.success || !validIds.has(parsed.data.discoveryId) || seen.has(parsed.data.discoveryId)) continue;
                seen.add(parsed.data.discoveryId);
                parsedRankings.push({
                  id: parsed.data.discoveryId,
                  priority: parsed.data.priority,
                  duplicate: parsed.data.duplicate,
                  reason: parsed.data.reason,
                });
              }
              if (parsedRankings.length > 0) {
                await db.$transaction(async tx => {
                  const stillRunning = await tx.aiRun.findFirst({ where: { id: runId, status: 'running' } });
                  if (!stillRunning) return;
                  let rank = 1;
                  for (const item of parsedRankings) {
                    await tx.aiDiscovery.update({
                      where: { id: item.id },
                      data: {
                        rank: rank++,
                        priority: item.priority,
                        selected: !item.duplicate && item.priority !== 'optional',
                        ...(item.reason ? { reason: item.reason } : {}),
                      },
                    });
                  }
                  for (const untouched of ordered) {
                    if (seen.has(untouched.id)) continue;
                    await tx.aiDiscovery.update({ where: { id: untouched.id }, data: { rank: rank++ } });
                  }
                }, { timeout: 15_000 });
              }
            }
          } catch (error) {
            if (controller.signal.aborted) {
              await db.aiRun.updateMany({ where: { id: runId, status: 'running' }, data: { status: 'paused', stage: 'curating' } });
              return;
            }
            rankingNote = error instanceof ProviderError
              ? `${error.message} Ideas remain available with their section priorities.`
              : 'Cross-book ranking did not finish. Ideas remain available with their section priorities.';
          }
        }
        await db.aiRun.updateMany({
          where: { id: runId, status: 'running' },
          data: { status: 'paused', stage: 'curating', ...(rankingNote ? { error: rankingNote } : {}) },
        });
      } else {
        await db.aiRun.updateMany({
          where: { id: runId, status: 'running' },
          data: { status: 'paused', stage: 'discovering' },
        });
      }
    } catch (error) {
      await db.aiRun.updateMany({
        where: { id: runId, status: 'running' },
        data: {
          status: controller.signal.aborted ? 'paused' : 'failed',
          error: controller.signal.aborted
            ? 'Paused. The current model call may still finish at the provider.'
            : (error instanceof ProviderError ? error.message : 'Stage 1 discovery did not finish. Check your provider settings, then continue from the last completed batch.'),
        },
      }).catch(() => {});
    } finally {
      jobs.active.delete(runId);
    }
  })();
}

export async function startMaterialGeneration(runId: string, provider?: AiProviderId, preset?: AiPresetId) {
  await recoverGeneration();
  const config = generationConfig(provider, preset ?? 'balanced');
  if (!config) {
    throw new InputError(
      provider ? 'The selected AI provider is not configured on this server.' : 'Configure Gemini or Claude in .env.local before starting.',
      503,
    );
  }
  if (config.id === 'n8n') {
    throw new InputError('Stage 2 generation requires Google Gemini or Anthropic Claude.', 400);
  }
  if (jobs.active.size) throw new InputError('Another AI analysis is running. Wait for it to finish or pause it.', 409);

  const controller = new AbortController();
  jobs.active.set(runId, controller);
  try {
    const run = await db.aiRun.findUnique({ where: { id: runId }, include: { book: true } });
    if (!run) throw new InputError('Analysis not found.', 404);
    if (run.mode !== 'tiered') throw new InputError('This analysis uses single-stage mode.', 409);
    if (run.status === 'running') throw new InputError('This analysis is already running.', 409);
    if (run.book.status !== 'ready') throw new InputError('Choose a book that has finished extracting.');

    const existingDrafts = await db.aiSuggestion.count({ where: { runId } });
    if (existingDrafts >= generationLimits.drafts) {
      throw new InputError('This analysis has reached its 200-draft limit.', 409);
    }

    const pendingRaw = await db.aiDiscovery.findMany({
      where: { runId, selected: true, status: 'discovered' },
      include: { unit: { select: { id: true, bookId: true, location: true, ordinal: true, text: true } } },
    });
    const pending = sortDiscoveries(pendingRaw);
    if (!pending.length) {
      throw new InputError('Select at least one discovered idea that does not already have a draft.', 409);
    }

    const totalSelected = await db.aiDiscovery.count({ where: { runId, selected: true } });
    const alreadyProcessed = Math.max(0, totalSelected - pending.length);
    await db.aiRun.update({
      where: { id: runId },
      data: { stage: 'generating', status: 'running', error: null, generated: alreadyProcessed, targetCount: totalSelected },
    });

    const segment = pending.slice(0, generationLimits.generateSegmentIdeas);
    const bookMeta = { title: run.book.title, author: run.book.author };

    void (async () => {
      try {
        for (let at = 0; at < segment.length; at += generationLimits.generateBatchIdeas) {
          if (controller.signal.aborted) break;
          const batch = segment.slice(at, Math.min(at + generationLimits.generateBatchIdeas, segment.length));
          const contexts: SelectedDiscoveryContext[] = [];
          const validBatch: typeof batch = [];
          const invalidIds: string[] = [];
          for (const item of batch) {
            if (item.unit.bookId !== run.bookId || item.unit.text.slice(item.start, item.end) !== item.quote) {
              invalidIds.push(item.id);
              continue;
            }
            validBatch.push(item);
            const extracted = extractDiscoveryContext(item.unit.text, item.start, item.end);
            contexts.push({
              discoveryId: item.id,
              location: item.unit.location,
              title: item.title,
              reason: item.reason,
              ...extracted,
            });
          }

          const rawItems = contexts.length
            ? await requestMaterialsForDiscoveries(config, bookMeta, contexts, controller.signal)
            : [];
          if (controller.signal.aborted) break;

          await db.$transaction(async tx => {
            const stillRunning = await tx.aiRun.findFirst({ where: { id: runId, status: 'running' } });
            if (!stillRunning) return;
            let skipped = 0;
            for (const invalidId of invalidIds) {
              await tx.aiDiscovery.update({ where: { id: invalidId }, data: { status: 'skipped' } });
              skipped++;
            }

            const byId = new Map<string, unknown>();
            for (const raw of rawItems) {
              if (raw && typeof raw === 'object' && typeof (raw as { discoveryId?: unknown }).discoveryId === 'string') {
                const key = (raw as { discoveryId: string }).discoveryId;
                if (!byId.has(key)) byId.set(key, raw);
              }
            }

            let draftCount = await tx.aiSuggestion.count({ where: { runId } });
            for (const discovery of validBatch) {
              const raw = byId.get(discovery.id);
              const parsed = discoveryMaterialItemSchema.safeParse(raw);
              if (!parsed.success || parsed.data.unsupported || !parsed.data.material || draftCount >= generationLimits.drafts) {
                await tx.aiDiscovery.update({ where: { id: discovery.id }, data: { status: 'skipped' } });
                skipped++;
                continue;
              }
              const duplicate = await tx.aiSuggestion.findFirst({
                where: { runId, unitId: discovery.unitId, start: discovery.start, end: discovery.end },
              });
              if (duplicate) {
                await tx.aiDiscovery.update({ where: { id: discovery.id }, data: { status: 'generated' } });
                continue;
              }
              await tx.aiSuggestion.create({
                data: {
                  runId,
                  discoveryId: discovery.id,
                  unitId: discovery.unitId,
                  start: discovery.start,
                  end: discovery.end,
                  quote: discovery.quote,
                  reason: discovery.reason,
                  timeSensitive: false,
                  freshnessNote: 'Freshness not checked; based on the book content.',
                  ...parsed.data.material,
                },
              });
              draftCount++;
              await tx.aiDiscovery.update({ where: { id: discovery.id }, data: { status: 'generated' } });
            }

            const processedNow = await tx.aiDiscovery.count({ where: { runId, selected: true, status: { not: 'discovered' } } });
            const totalNow = await tx.aiDiscovery.count({ where: { runId, selected: true } });
            await tx.aiRun.update({
              where: { id: runId },
              data: { generated: processedNow, targetCount: totalNow, skipped: { increment: skipped } },
            });
          }, { timeout: 15_000 });
        }

        const remainingSelected = await db.aiDiscovery.count({ where: { runId, selected: true, status: 'discovered' } });
        const freshRun = await db.aiRun.findUnique({ where: { id: runId } });
        const discoveryComplete = Boolean(freshRun && freshRun.nextChunk >= freshRun.totalChunks);
        const fullyDone = remainingSelected === 0 && discoveryComplete && !controller.signal.aborted;
        const nextStage = fullyDone ? 'completed' : remainingSelected === 0 ? 'curating' : 'generating';
        await db.aiRun.updateMany({
          where: { id: runId, status: 'running' },
          data: { status: fullyDone ? 'completed' : 'paused', stage: nextStage },
        });
      } catch (error) {
        await db.aiRun.updateMany({
          where: { id: runId, status: 'running' },
          data: {
            status: controller.signal.aborted ? 'paused' : 'failed',
            error: controller.signal.aborted
              ? 'Paused. The current model call may still finish at the provider.'
              : (error instanceof ProviderError ? error.message : 'Stage 2 study generation did not finish. Check your provider settings, then continue.'),
          },
        }).catch(() => {});
      } finally {
        jobs.active.delete(runId);
      }
    })();
    return runId;
  } catch (error) {
    jobs.active.delete(runId);
    throw error;
  }
}

export async function startGeneration(
  bookId: string,
  runId?: string,
  provider?: AiProviderId,
  preset?: AiPresetId,
  requestedMode?: AiWorkflowMode,
) {
  await recoverGeneration();
  const config = generationConfig(provider, preset);
  if (!config) {
    throw new InputError(
      provider
        ? 'The selected AI provider is not configured on this server.'
        : 'Configure Gemini, Claude, or n8n in .env.local before starting.',
      503,
    );
  }

  if (runId) {
    const existing = await db.aiRun.findFirst({ where: { id: runId, bookId } });
    if (!existing) throw new InputError('Analysis not found.', 404);
    if (existing.mode === 'tiered' && existing.stage === 'generating') {
      return startMaterialGeneration(runId, provider, preset);
    }
  }

  if (jobs.active.size) throw new InputError('Another AI analysis is running. Wait for it to finish or pause it.', 409);
  const controller = new AbortController();
  const reservation = runId ?? 'starting';
  jobs.active.set(reservation, controller);
  let id: string | undefined;

  try {
    const book = await db.book.findUnique({ where: { id: bookId }, include: { units: { orderBy: { ordinal: 'asc' } } } });
    if (!book || book.status !== 'ready') throw new InputError('Choose a book that has finished extracting.');
    const chunks = bookChunks(book.units);
    if (!chunks.length) throw new InputError('This book has no readable text.');

    let run = runId ? await db.aiRun.findFirst({ where: { id: runId, bookId, status: { in: ['paused', 'failed'] } } }) : null;
    if (runId && !run) throw new InputError('This analysis cannot be continued.', 409);

    const mode: AiWorkflowMode = run
      ? (run.mode === 'tiered' ? 'tiered' : 'single')
      : (config.id === 'n8n'
        ? (requestedMode === 'tiered' ? (() => { throw new InputError('Tiered 2-stage analysis requires Google Gemini or Anthropic Claude.', 400); })() : 'single')
        : (requestedMode ?? 'tiered'));

    if (mode === 'tiered') {
      if (config.id === 'n8n') throw new InputError('Tiered 2-stage analysis requires Google Gemini or Anthropic Claude.', 400);
      if (run && run.nextChunk >= chunks.length) {
        throw new InputError('Stage 1 discovery is already complete. Choose your ideas and start Stage 2 generation.', 409);
      }
      const fastConfig = generationConfig(config.id, 'fast');
      if (!fastConfig || fastConfig.id === 'n8n') throw new InputError('Fast discovery model is not configured for this provider.', 503);

      if (!run) {
        if (await db.aiRun.count({ where: { bookId } }) >= generationLimits.runsPerBook) {
          throw new InputError('This book has reached its 100-analysis history limit.', 409);
        }
        run = await db.aiRun.create({
          data: {
            bookId,
            topic: 'Valuable concepts from this book',
            mode: 'tiered',
            stage: 'discovering',
            totalChunks: chunks.length,
            batches: Math.ceil(chunks.length / generationLimits.discoveryBatchChunks),
          },
        });
      } else {
        run = await db.aiRun.update({ where: { id: run.id }, data: { status: 'running', stage: 'discovering', error: null } });
      }
      id = run.id;
      jobs.active.delete(reservation);
      jobs.active.set(id, controller);
      runTieredDiscoveryLoop(run.id, { id: book.id, title: book.title, author: book.author }, chunks, run.nextChunk, fastConfig, controller);
      return run.id;
    }

    if (!run) {
      if (await db.aiRun.count({ where: { bookId } }) >= generationLimits.runsPerBook) {
        throw new InputError('This book has reached its 100-analysis history limit.', 409);
      }
      run = await db.aiRun.create({
        data: {
          bookId,
          topic: 'Valuable concepts from this book',
          mode: 'single',
          stage: 'single',
          totalChunks: chunks.length,
          batches: Math.ceil(chunks.length / generationLimits.batchChunks),
        },
      });
    } else {
      run = await db.aiRun.update({ where: { id: run.id }, data: { status: 'running', error: null } });
    }
    id = run.id;
    jobs.active.delete(reservation);
    jobs.active.set(id, controller);
    runSingleStageLoop(run.id, { id: book.id, title: book.title, author: book.author }, chunks, run.nextChunk, config, controller);
    return run.id;
  } catch (error) {
    jobs.active.delete(reservation);
    if (id) jobs.active.delete(id);
    throw error;
  }
}

export async function pauseGeneration(id: string) {
  await recoverGeneration();
  const run = await db.aiRun.findUnique({ where: { id } });
  if (!run) throw new InputError('Analysis not found.', 404);
  await db.aiRun.updateMany({ where: { id, status: 'running' }, data: { status: 'paused', error: 'Paused. The current model call may still finish at the provider.' } });
  jobs.active.get(id)?.abort();
}
