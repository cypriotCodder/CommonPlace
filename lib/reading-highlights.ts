import type { BookGuideItem, BookGuidePriority } from './book-types';

export interface ParagraphSegment {
  text: string;
  start: number;
  end: number;
  item: BookGuideItem | null;
  isFirstForItem: boolean;
}

export interface HighlightedParagraph {
  start: number;
  end: number;
  segments: ParagraphSegment[];
}

export interface UnitGuideSummary {
  essential: number;
  useful: number;
  optional: number;
  saved: number;
  total: number;
  hasKey: boolean;
}

const priorityWeight: Record<BookGuidePriority, number> = {
  essential: 0,
  useful: 1,
  optional: 2,
  saved: 3,
};

export function summarizeGuideByUnit(items: BookGuideItem[]): Map<string, UnitGuideSummary> {
  const map = new Map<string, UnitGuideSummary>();
  for (const item of items) {
    let summary = map.get(item.unitId);
    if (!summary) {
      summary = { essential: 0, useful: 0, optional: 0, saved: 0, total: 0, hasKey: false };
      map.set(item.unitId, summary);
    }
    summary[item.priority]++;
    summary.total++;
    if (item.priority === 'essential' || item.priority === 'useful' || item.priority === 'saved') {
      summary.hasKey = true;
    }
  }
  return map;
}

export function formatUnitImportanceLabel(summary: UnitGuideSummary | undefined): string {
  if (!summary || summary.total === 0) return '';
  const parts: string[] = [];
  if (summary.essential > 0) parts.push(`${summary.essential} essential`);
  if (summary.useful > 0) parts.push(`${summary.useful} useful`);
  if (summary.optional > 0 && parts.length === 0) parts.push(`${summary.optional} optional`);
  if (summary.saved > 0) parts.push(`${summary.saved} saved`);
  return parts.join(' · ');
}

function resolveNonOverlappingRanges(items: BookGuideItem[], textLength: number): BookGuideItem[] {
  const valid = items
    .filter(item => Number.isInteger(item.start) && Number.isInteger(item.end) && item.start >= 0 && item.end > item.start && item.end <= textLength)
    .sort((a, b) => {
      const pDiff = priorityWeight[a.priority] - priorityWeight[b.priority];
      if (pDiff !== 0) return pDiff;
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.start !== b.start) return a.start - b.start;
      return (b.end - b.start) - (a.end - a.start);
    });

  const accepted: BookGuideItem[] = [];
  for (const candidate of valid) {
    const overlaps = accepted.some(existing => candidate.start < existing.end && candidate.end > existing.start);
    if (!overlaps) accepted.push(candidate);
  }
  return accepted.sort((a, b) => a.start - b.start);
}

function splitParagraphSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  const separator = /\r?\n[ \t]*\r?\n+/g;
  let cursor = 0;

  const pushTrimmed = (rawStart: number, rawEnd: number) => {
    let start = rawStart;
    let end = rawEnd;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end > start) spans.push({ start, end });
  };

  let match: RegExpExecArray | null;
  while ((match = separator.exec(text)) !== null) {
    pushTrimmed(cursor, match.index);
    cursor = match.index + match[0].length;
  }
  pushTrimmed(cursor, text.length);
  return spans;
}

export function buildHighlightedParagraphs(text: string, unitItems: BookGuideItem[]): HighlightedParagraph[] {
  const spans = splitParagraphSpans(text);
  const ranges = resolveNonOverlappingRanges(unitItems, text.length);
  const seenItemIds = new Set<string>();

  return spans.map(({ start, end }) => {
    if (ranges.length === 0) {
      return {
        start,
        end,
        segments: [{ text: text.slice(start, end), start, end, item: null, isFirstForItem: false }],
      };
    }

    const segments: ParagraphSegment[] = [];
    let cursor = start;

    for (const item of ranges) {
      if (item.end <= start) continue;
      if (item.start >= end) break;
      const segStart = Math.max(start, item.start);
      const segEnd = Math.min(end, item.end);
      if (segStart > cursor) {
        segments.push({
          text: text.slice(cursor, segStart),
          start: cursor,
          end: segStart,
          item: null,
          isFirstForItem: false,
        });
      }
      const isFirstForItem = !seenItemIds.has(item.id);
      seenItemIds.add(item.id);
      segments.push({
        text: text.slice(segStart, segEnd),
        start: segStart,
        end: segEnd,
        item,
        isFirstForItem,
      });
      cursor = segEnd;
    }

    if (cursor < end) {
      segments.push({
        text: text.slice(cursor, end),
        start: cursor,
        end,
        item: null,
        isFirstForItem: false,
      });
    }

    return { start, end, segments };
  });
}
