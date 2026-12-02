import { NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '../../../../../lib/db';
import { aiPresetIdSchema, aiProviderIdSchema } from '../../../../../lib/ai/contracts';
import { pauseGeneration, recoverGeneration, sortDiscoveries, startGeneration, startMaterialGeneration } from '../../../../../lib/ai/jobs';
import { apiError, InputError, jsonBody, privateJson, requireLocal } from '../../../../../lib/local-api';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context) {
  try {
    requireLocal(request); await recoverGeneration();
    const { id } = await context.params;
    const before = request.nextUrl.searchParams.get('before');
    if (before && !/^c[a-z0-9]{10,40}$/.test(before)) throw new InputError('Invalid draft cursor.');
    const run = await db.aiRun.findUnique({ where: { id }, include: { _count: { select: { suggestions: true, discoveries: true } } } });
    if (!run) throw new InputError('Analysis not found.', 404);
    const [discoveriesRaw, drafts] = await Promise.all([
      before
        ? Promise.resolve([])
        : db.aiDiscovery.findMany({
            where: { runId: id },
            include: {
              unit: { select: { location: true, bookId: true, ordinal: true } },
              suggestion: { select: { id: true, status: true } },
            },
          }),
      db.aiSuggestion.findMany({
        where: { runId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 21,
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
        include: { unit: { select: { location: true, bookId: true } } },
      }),
    ]);
    const discoveries = sortDiscoveries(discoveriesRaw).map(item => ({
      id: item.id,
      unitId: item.unitId,
      start: item.start,
      end: item.end,
      quote: item.quote,
      title: item.title,
      reason: item.reason,
      priority: item.priority,
      rank: item.rank,
      selected: item.selected,
      status: item.status,
      unit: { bookId: item.unit.bookId, location: item.unit.location },
      suggestion: item.suggestion,
    }));
    const items = drafts.slice(0, 20);
    return privateJson({ run, discoveries, items, nextCursor: drafts.length > 20 ? items.at(-1)!.id : null });
  } catch (error) { return apiError(error); }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    requireLocal(request, true); const { id } = await context.params;
    const parsed = z.discriminatedUnion('action', [
      z.object({ action: z.literal('pause') }).strict(),
      z.object({ action: z.literal('continue'), consent: z.literal(true), provider: aiProviderIdSchema.optional(), preset: aiPresetIdSchema.optional() }).strict(),
      z.object({ action: z.literal('generate'), consent: z.literal(true), provider: aiProviderIdSchema.optional(), preset: aiPresetIdSchema.optional() }).strict(),
    ]).safeParse(await jsonBody(request));
    if (!parsed.success) throw new InputError('Choose pause, confirm continuation, or confirm Stage 2 generation.');
    if (parsed.data.action === 'pause') await pauseGeneration(id);
    else if (parsed.data.action === 'generate') {
      await startMaterialGeneration(id, parsed.data.provider, parsed.data.preset);
    } else {
      const run = await db.aiRun.findUnique({ where: { id } });
      if (!run) throw new InputError('Analysis not found.', 404);
      await startGeneration(run.bookId, id, parsed.data.provider, parsed.data.preset);
    }
    return privateJson({ ok: true });
  } catch (error) { return apiError(error); }
}
