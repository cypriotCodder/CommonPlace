import { NextRequest } from 'next/server';
import { db } from '../../../../../lib/db';
import type { BookGuideItem, BookGuidePriority, BookReadingGuide } from '../../../../../lib/book-types';
import { apiError, InputError, privateJson, requireLocal } from '../../../../../lib/local-api';

const priorityOrder: Record<BookGuidePriority, number> = {
  essential: 0,
  accepted: 1,
  useful: 2,
  optional: 3,
  saved: 4,
};

function normalizePriority(value: string): BookGuidePriority {
  if (value === 'essential' || value === 'useful' || value === 'optional') return value;
  return 'useful';
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    requireLocal(request);
    const { id } = await context.params;
    const book = await db.book.findFirst({ where: { id, status: 'ready' }, select: { id: true } });
    if (!book) throw new InputError('Book not found.', 404);

    // Prefer the most recent AI run that has discoveries or suggestions so an empty/aborted run
    // never erases an existing reading guide.
    const latestRun = await db.aiRun.findFirst({
      where: {
        bookId: id,
        OR: [{ discoveries: { some: {} } }, { suggestions: { some: {} } }],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        mode: true,
        stage: true,
        status: true,
        nextChunk: true,
        totalChunks: true,
      },
    });

    const items: BookGuideItem[] = [];
    const seenRanges = new Set<string>();

    if (latestRun) {
      const discoveries = await db.aiDiscovery.findMany({
        where: { runId: latestRun.id },
        take: 200,
        include: { suggestion: { select: { status: true, materialId: true } } },
      });

      if (discoveries.length > 0) {
        for (const item of discoveries) {
          seenRanges.add(`${item.unitId}:${item.start}:${item.end}`);
          items.push({
            id: `disc:${item.id}`,
            source: 'discovery',
            unitId: item.unitId,
            start: item.start,
            end: item.end,
            quote: item.quote,
            title: item.title,
            reason: item.reason,
            priority: normalizePriority(item.priority),
            rank: item.rank,
            selected: item.selected,
            accepted: item.suggestion?.status === 'accepted' && !!item.suggestion.materialId,
            materialId: item.suggestion?.materialId ?? null,
          });
        }
      } else {
        // Practice-directly runs have no AI-reported idea list, only drafts. A draft marks the Reader only
        // once the learner has reviewed and accepted it; pending or discarded drafts stay in AI Workspace.
        const suggestions = await db.aiSuggestion.findMany({
          where: { runId: latestRun.id, status: 'accepted' },
          orderBy: { createdAt: 'asc' },
          take: 200,
        });
        suggestions.forEach((item, index) => {
          seenRanges.add(`${item.unitId}:${item.start}:${item.end}`);
          items.push({
            id: `sug:${item.id}`,
            source: 'suggestion',
            unitId: item.unitId,
            start: item.start,
            end: item.end,
            quote: item.quote,
            title: item.title,
            reason: item.reason,
            // The run never ranked these: show them as accepted, not as an invented AI tier.
            priority: 'accepted',
            rank: index + 1,
            selected: true,
            accepted: item.status === 'accepted' && !!item.materialId,
            materialId: item.materialId,
          });
        });
      }
    }

    // Also include saved passages anchored to units in this book (skip exact range duplicates).
    const passages = await db.passage.findMany({
      where: { bookId: id, unitId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { material: { select: { id: true, title: true } } },
    });

    for (const passage of passages) {
      if (!passage.unitId) continue;
      const rangeKey = `${passage.unitId}:${passage.start}:${passage.end}`;
      if (seenRanges.has(rangeKey)) continue;
      seenRanges.add(rangeKey);
      items.push({
        id: `pas:${passage.id}`,
        source: 'passage',
        unitId: passage.unitId,
        start: passage.start,
        end: passage.end,
        quote: passage.quote,
        title: passage.material?.title ?? 'Saved passage',
        reason: passage.material
          ? 'Accepted study material saved from this passage.'
          : 'Verbatim passage you saved while reading.',
        priority: 'saved',
        rank: 9999,
        selected: true,
        accepted: !!passage.material,
        materialId: passage.material?.id ?? null,
      });
    }

    items.sort((a, b) => {
      const pDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
      if (pDiff !== 0) return pDiff;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.start - b.start;
    });

    const guide: BookReadingGuide = {
      bookId: id,
      runId: latestRun?.id ?? null,
      runMode: latestRun?.mode ?? null,
      runStage: latestRun?.stage ?? null,
      runStatus: latestRun?.status ?? null,
      scannedChunks: latestRun?.nextChunk ?? 0,
      totalChunks: latestRun?.totalChunks ?? 0,
      items,
    };

    return privateJson(guide);
  } catch (error) { return apiError(error); }
}
