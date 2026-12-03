import { z } from 'zod';

export const choiceSchema = z.object({ id: z.enum(['a', 'b', 'c', 'd']), text: z.string().trim().min(1).max(1000) }).strict();
export const materialSchema = z.object({
  title: z.string().trim().min(1).max(180),
  question: z.string().trim().min(1).max(1000),
  answer: z.string().trim().min(1).max(3000),
  prompt: z.string().trim().min(1).max(2000),
  choices: z.array(choiceSchema).min(2).max(4),
  correctChoice: z.enum(['a', 'b', 'c', 'd']),
  explanation: z.string().trim().min(1).max(3000),
}).strict().refine(value => new Set(value.choices.map(choice => choice.id)).size === value.choices.length && value.choices.some(choice => choice.id === value.correctChoice), { message: 'Use unique choice IDs and identify an existing correct choice.' });

export const suggestionSchema = z.object({
  chunkId: z.string().max(100),
  quote: z.string().min(20).max(4000),
  reason: z.string().trim().min(1).max(1000),
  timeSensitive: z.boolean().optional().default(false),
  freshnessNote: z.string().trim().min(1).max(1000).optional().default('Freshness not checked; based on the book content.'),
  material: materialSchema,
}).strict();
export const batchResponseSchema = z.object({
  version: z.literal(1), runId: z.string(), batchId: z.string(),
  suggestions: z.array(z.unknown()).max(6),
}).strict();
export type MaterialDraft = z.infer<typeof materialSchema>;
export interface SourceChunk { id: string; unitId: string; start: number; location: string; text: string }
export interface GenerationBatch {
  version: 1; runId: string; batchId: string; topic: string;
  book: { title: string; author: string };
  chunks: SourceChunk[];
}

export const aiProviderIdSchema = z.enum(['gemini', 'claude', 'n8n']);
export type AiProviderId = z.infer<typeof aiProviderIdSchema>;
export const aiPresetIdSchema = z.enum(['fast', 'balanced', 'deep']);
export type AiPresetId = z.infer<typeof aiPresetIdSchema>;
export const aiWorkflowModeSchema = z.enum(['single', 'tiered']);
export type AiWorkflowMode = z.infer<typeof aiWorkflowModeSchema>;
export const aiRunStageSchema = z.enum(['single', 'discovering', 'curating', 'generating', 'completed']);
export type AiRunStage = z.infer<typeof aiRunStageSchema>;
export const discoveryPrioritySchema = z.enum(['essential', 'useful', 'optional']);
export type DiscoveryPriority = z.infer<typeof discoveryPrioritySchema>;

export const presetRecommendationSchema = z.object({
  preset: aiPresetIdSchema,
  complexity: z.enum(['introductory', 'intermediate', 'dense_academic']),
  reason: z.string().trim().min(1).max(600),
}).strict();
export type PresetRecommendationResult = z.infer<typeof presetRecommendationSchema>;

export const discoveryCandidateSchema = z.object({
  chunkId: z.string().max(100),
  quote: z.string().min(20).max(4000),
  title: z.string().trim().min(1).max(180),
  reason: z.string().trim().min(1).max(1000),
  priority: discoveryPrioritySchema,
}).strict();
export type DiscoveryCandidate = z.infer<typeof discoveryCandidateSchema>;

export const discoveryRankingItemSchema = z.object({
  discoveryId: z.string().min(1).max(100),
  priority: discoveryPrioritySchema,
  duplicate: z.boolean().optional().default(false),
  reason: z.string().trim().min(1).max(1000).optional(),
}).strict();
export type DiscoveryRankingItem = z.infer<typeof discoveryRankingItemSchema>;

export const discoveryMaterialItemSchema = z.object({
  discoveryId: z.string().min(1).max(100),
  unsupported: z.boolean().optional().default(false),
  unsupportedReason: z.string().trim().max(600).optional(),
  material: materialSchema.optional(),
}).strict().refine(value => value.unsupported || Boolean(value.material), {
  message: 'Each item must either provide valid study material or declare unsupported: true.',
});
export type DiscoveryMaterialItem = z.infer<typeof discoveryMaterialItemSchema>;

export const discoverySelectionPatchSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('toggle'), discoveryId: z.string().min(1).max(100), selected: z.boolean() }).strict(),
  z.object({ action: z.literal('preset'), preset: z.enum(['essential', 'recommended', 'all', 'none']) }).strict(),
]);

export const approvalSchema = z.object({ material: materialSchema, reviewed: z.literal(true), verifiedSource: z.string().url().max(2000).optional() }).strict();

export const generationLimits = {
  segmentChunks: 12,
  chunkChars: 5000,
  overlap: 250,
  batchChunks: 2,
  drafts: 200,
  approved: 200,
  runsPerBook: 100,
  discoveryBatchChunks: 4,
  discoverySegmentChunks: 200,
  discoveryCandidatesPerBatch: 4,
  maxDiscoveries: 200,
  rankingMinDiscoveries: 4,
  generateBatchIdeas: 2,
  generateSegmentIdeas: 24,
  contextRadiusChars: 1200,
} as const;
