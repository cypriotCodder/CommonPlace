import type { AiPresetId, AiProviderId, MaterialDraft } from './contracts';
export type { AiPresetId, AiProviderId };
export interface PublicAiPreset { id: AiPresetId; label: string; model: string; summary: string }
export interface PublicAiProvider { id: AiProviderId; label: string; destination: string; model: string | null; defaultPreset: AiPresetId | null; classifierModel: string | null; presets: PublicAiPreset[] }
export interface AiConfig { configured: boolean; destination: string | null; provider: string | null; defaultProvider: AiProviderId | null; providers: PublicAiProvider[]; message: string | null }
export interface AiPresetRecommendation { provider: AiProviderId; classifierModel: string; preset: AiPresetId; recommendedModel: string; complexity: 'introductory' | 'intermediate' | 'dense_academic'; reason: string; sampledChars: number; excerptCount: number }
export interface AiPreview { totalChunks: number; totalCalls: number; callsPerStep: number; charactersPerStep: number }
export interface AiRunInfo { id: string; status: string; totalChunks: number; nextChunk: number; completed: number; batches: number; skipped: number; error: string | null; createdAt: string; _count?: { suggestions: number } }
export interface AiDraft extends MaterialDraft { id: string; unitId: string; quote: string; reason: string; timeSensitive: boolean; freshnessNote: string; status: string; unit: { bookId: string; location: string } }
export interface AiPage { run: AiRunInfo; items: AiDraft[]; nextCursor: string | null }
export interface ApprovedMaterial { id: string; title: string; topic: string; question: string; answer: string; prompt: string; choices: { id: string; text: string }[];
  timeSensitive: boolean; freshnessNote: string; verifiedSource: string | null; checkedAt: string | null;
  passage: { id: string; title: string; author: string; location: string; quote: string; bookId: string | null } }
