export interface LibraryBookAiSummary {
  status: string;
  stage: string;
  scannedChunks: number;
  totalChunks: number;
  discoveriesCount: number;
  draftsCount: number;
  /** Drafts from this run still waiting for the learner's review. */
  pendingDraftsCount?: number;
}

export interface LibraryBook {
  id: string;
  title: string;
  author: string;
  format: string;
  status: string;
  progress: number;
  total: number;
  error: string | null;
  lastUnitId?: string | null;
  lastLocation?: string | null;
  lastOrdinal?: number | null;
  readUnitsCount?: number;
  acceptedCount?: number;
  latestAiRun?: LibraryBookAiSummary | null;
  _count: { units: number; passages: number };
}
export interface BookUnitSummary { id: string; ordinal: number; location: string; readAt?: string | null }
export interface SourceUnit { id: string; bookId: string; location: string; text: string; readAt?: string | null }
/** AI tiers (essential/useful/optional), plus two learner-owned kinds with no AI ranking:
 * `accepted` (a practice-directly draft the learner accepted) and `saved` (a passage they clipped). */
export type BookGuidePriority = 'essential' | 'useful' | 'optional' | 'accepted' | 'saved';
export interface BookGuideItem {
  id: string;
  source: 'discovery' | 'suggestion' | 'passage';
  unitId: string;
  start: number;
  end: number;
  quote: string;
  title: string;
  reason: string;
  priority: BookGuidePriority;
  rank: number;
  selected: boolean;
  accepted: boolean;
  materialId: string | null;
}
export interface BookReadingGuide {
  bookId: string;
  runId: string | null;
  runMode: string | null;
  runStage: string | null;
  runStatus: string | null;
  scannedChunks: number;
  totalChunks: number;
  items: BookGuideItem[];
}
export interface SavedPassage {
  id: string; quote: string; title: string; author: string; location: string;
  bookId: string | null; unitId: string | null;
}
export interface PassagePage { items: SavedPassage[]; nextCursor: string | null }
