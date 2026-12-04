import type { AiPresetId, AiProviderId, AiRunStage, AiWorkflowMode, DiscoveryPriority, MaterialDraft } from './contracts';
export type { AiPresetId, AiProviderId, AiRunStage, AiWorkflowMode, DiscoveryPriority };
export interface PublicAiPreset { id: AiPresetId; label: string; model: string; summary: string }
export interface PublicAiProvider { id: AiProviderId; label: string; destination: string; model: string | null; defaultPreset: AiPresetId | null; classifierModel: string | null; presets: PublicAiPreset[] }
export interface AiConfig { configured: boolean; destination: string | null; provider: string | null; defaultProvider: AiProviderId | null; providers: PublicAiProvider[]; message: string | null }
export interface AiPresetRecommendation { provider: AiProviderId; classifierModel: string; preset: AiPresetId; recommendedModel: string; complexity: 'introductory' | 'intermediate' | 'dense_academic'; reason: string; sampledChars: number; excerptCount: number }
export interface AiTieredPreview {
  discoveryCallsTotal: number;
  discoveryCallsPerStep: number;
  discoveryChunksPerStep: number;
  discoveryCharsPerStep: number;
  ideasPerCall: number;
  ideasPerStep: number;
}
export interface AiPreview {
  totalChunks: number;
  totalCalls: number;
  callsPerStep: number;
  charactersPerStep: number;
  tiered: AiTieredPreview;
}
export interface AiRunInfo {
  id: string;
  mode: AiWorkflowMode;
  stage: AiRunStage;
  status: string;
  totalChunks: number;
  nextChunk: number;
  completed: number;
  batches: number;
  skipped: number;
  generated: number;
  targetCount: number;
  error: string | null;
  createdAt: string;
  _count?: { suggestions: number; discoveries?: number };
}
export interface AiDiscoveryItem {
  id: string;
  unitId: string;
  start: number;
  end: number;
  quote: string;
  title: string;
  reason: string;
  priority: DiscoveryPriority;
  rank: number;
  selected: boolean;
  status: string;
  unit: { bookId: string; location: string };
  suggestion: { id: string; status: string } | null;
}
export interface AiDraft extends MaterialDraft {
  id: string;
  discoveryId?: string | null;
  unitId: string;
  quote: string;
  reason: string;
  timeSensitive: boolean;
  freshnessNote: string;
  status: string;
  unit: { bookId: string; location: string };
}
export interface AiPage { run: AiRunInfo; discoveries: AiDiscoveryItem[]; items: AiDraft[]; nextCursor: string | null }
export interface ApprovedMaterial { id: string; title: string; topic: string; question: string; answer: string; prompt: string; choices: { id: string; text: string }[];
  timeSensitive: boolean; freshnessNote: string; verifiedSource: string | null; checkedAt: string | null;
  passage: { id: string; title: string; author: string; location: string; quote: string; bookId: string | null; unitId?: string | null } }
