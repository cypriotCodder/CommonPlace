import { generationLimits, type SourceChunk } from './contracts';

/** Cover every extracted section in reading order. Progress is resumable in bounded segments. */
export function bookChunks(units: { id: string; location: string; text: string }[]): SourceChunk[] {
  const chunks: SourceChunk[] = [];
  for (const unit of units) {
    for (let start = 0; start < unit.text.length; start += generationLimits.chunkChars - generationLimits.overlap) {
      const text = unit.text.slice(start, start + generationLimits.chunkChars);
      if (text.trim()) chunks.push({ id: `${unit.id}:${start}`, unitId: unit.id, start, location: unit.location, text });
      if (start + generationLimits.chunkChars >= unit.text.length) break;
    }
  }
  return chunks;
}

export function locateQuote(chunk: SourceChunk, quote: string) {
  const offset = chunk.text.indexOf(quote);
  if (offset < 0 || chunk.text.indexOf(quote, offset + 1) >= 0) return null;
  return { start: chunk.start + offset, end: chunk.start + offset + quote.length };
}

/** Extract bounded surrounding text from SQLite without modifying the verified quotation. */
export function extractDiscoveryContext(unitText: string, start: number, end: number, radius: number = generationLimits.contextRadiusChars) {
  const beforeStart = Math.max(0, start - radius);
  const afterEnd = Math.min(unitText.length, end + radius);
  return {
    contextBefore: unitText.slice(beforeStart, start),
    quote: unitText.slice(start, end),
    contextAfter: unitText.slice(end, afterEnd),
  };
}

/** Pick up to 3 bounded excerpts (beginning, middle, end) for cheap pre-flight preset classification. */
export function sampleBookExcerpts(units: { location: string; text: string }[], maxExcerpts = 3, maxCharsPerExcerpt = 1500) {
  const nonEmpty = units.filter(unit => unit.text.trim().length > 0);
  if (!nonEmpty.length) return [];
  const rawIndices = nonEmpty.length <= maxExcerpts
    ? nonEmpty.map((_, index) => index)
    : [0, Math.floor((nonEmpty.length - 1) / 2), nonEmpty.length - 1];
  const indices = [...new Set(rawIndices)];
  return indices.map(index => {
    const unit = nonEmpty[index];
    const text = unit.text.trim().slice(0, maxCharsPerExcerpt);
    return { location: unit.location, text };
  });
}
