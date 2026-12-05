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
  accepted: number;
  saved: number;
  total: number;
  hasKey: boolean;
}

const priorityWeight: Record<BookGuidePriority, number> = {
  essential: 0,
  accepted: 1,
  useful: 2,
  optional: 3,
  saved: 4,
};

export function summarizeGuideByUnit(items: BookGuideItem[]): Map<string, UnitGuideSummary> {
  const map = new Map<string, UnitGuideSummary>();
  for (const item of items) {
    let summary = map.get(item.unitId);
    if (!summary) {
      summary = { essential: 0, useful: 0, optional: 0, accepted: 0, saved: 0, total: 0, hasKey: false };
      map.set(item.unitId, summary);
    }
    summary[item.priority]++;
    summary.total++;
    if (item.priority !== 'optional') {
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
  if (summary.accepted > 0) parts.push(`${summary.accepted} accepted`);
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

export interface TextSelectionOffsets {
  start: number;
  end: number;
  quote: string;
}

export function trimSelectionOffsets(sourceText: string, rawStart: number, rawEnd: number, maxLength = 20_000): TextSelectionOffsets | null {
  let start = Math.max(0, Math.min(sourceText.length, rawStart));
  let end = Math.max(0, Math.min(sourceText.length, rawEnd));
  if (end <= start) return null;
  while (start < end && /\s/.test(sourceText[start])) start++;
  while (end > start && /\s/.test(sourceText[end - 1])) end--;
  if (end <= start || end - start > maxLength) return null;
  return { start, end, quote: sourceText.slice(start, end) };
}

function localOffsetInElement(el: Element, container: Node, offset: number): number {
  const probe = el.ownerDocument.createRange();
  probe.selectNodeContents(el);
  probe.setEnd(container, offset);
  return probe.toString().length;
}

export function resolveDomRangeOffsets(proseRoot: HTMLElement, range: Range, sourceText: string): TextSelectionOffsets | null {
  if (range.collapsed) return null;
  const startNode = range.startContainer;
  const endNode = range.endContainer;
  if (!proseRoot.contains(startNode) || !proseRoot.contains(endNode)) return null;

  const startEl = startNode.nodeType === 1 ? (startNode as Element) : startNode.parentElement;
  const endEl = endNode.nodeType === 1 ? (endNode as Element) : endNode.parentElement;
  if (startEl?.closest('.highlight-inspector') || endEl?.closest('.highlight-inspector')) return null;

  const segments = Array.from(proseRoot.querySelectorAll<HTMLElement>('[data-seg-start][data-seg-end]'))
    .filter(el => !el.closest('.highlight-inspector') && range.intersectsNode(el));
  if (segments.length === 0) return null;

  const first = segments[0];
  const last = segments[segments.length - 1];
  const firstStart = Number(first.dataset.segStart);
  const firstEnd = Number(first.dataset.segEnd);
  const lastStart = Number(last.dataset.segStart);
  const lastEnd = Number(last.dataset.segEnd);
  if (!Number.isInteger(firstStart) || !Number.isInteger(firstEnd) || !Number.isInteger(lastStart) || !Number.isInteger(lastEnd)) {
    return null;
  }

  const rawStart = first.contains(startNode)
    ? Math.min(firstEnd, firstStart + localOffsetInElement(first, startNode, range.startOffset))
    : firstStart;
  const rawEnd = last.contains(endNode)
    ? Math.min(lastEnd, lastStart + localOffsetInElement(last, endNode, range.endOffset))
    : lastEnd;

  return trimSelectionOffsets(sourceText, rawStart, rawEnd);
}

/** Inverse of resolveDomRangeOffsets: build a DOM Range for source-text offsets in rendered prose segments. */
export function rangeFromOffsets(proseRoot: HTMLElement, start: number, end: number): Range | null {
  if (end <= start) return null;
  const segments = Array.from(proseRoot.querySelectorAll<HTMLElement>('[data-seg-start][data-seg-end]'))
    .filter(el => !el.closest('.highlight-inspector'));
  const locate = (offset: number, preferEnd: boolean): { node: Node; offset: number } | null => {
    for (const el of segments) {
      const segStart = Number(el.dataset.segStart);
      const segEnd = Number(el.dataset.segEnd);
      const inside = preferEnd ? offset > segStart && offset <= segEnd : offset >= segStart && offset < segEnd;
      if (!inside) continue;
      const text = el.firstChild;
      if (!text || text.nodeType !== 3) return null;
      return { node: text, offset: Math.min(offset - segStart, text.textContent?.length ?? 0) };
    }
    return null;
  };
  const from = locate(start, false);
  const to = locate(end, true);
  if (!from || !to) return null;
  const range = proseRoot.ownerDocument.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

export function appendQuoteToNotes(existing: string, quote: string, location: string): string {
  const block = `> ${quote.trim().replace(/\r?\n/g, '\n> ')}\n— ${location}`;
  const trimmed = existing.trimEnd();
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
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
