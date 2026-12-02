import { NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '../../../../lib/db';
import { generationConfig } from '../../../../lib/ai/config';
import { ProviderError, requestPresetRecommendation } from '../../../../lib/ai/providers';
import { sampleBookExcerpts } from '../../../../lib/ai/sources';
import type { AiPresetRecommendation } from '../../../../lib/ai/types';
import { apiError, InputError, jsonBody, privateJson, requireLocal } from '../../../../lib/local-api';

const recommendRequestSchema = z.object({
  bookId: z.string().uuid(),
  provider: z.enum(['gemini', 'claude']),
  consent: z.literal(true),
}).strict();

export async function POST(request: NextRequest) {
  try {
    requireLocal(request, true);
    const parsed = recommendRequestSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw new InputError('Choose a ready book, select Gemini or Claude, and confirm sharing sample excerpts.');
    const fastConfig = generationConfig(parsed.data.provider, 'fast');
    if (!fastConfig || fastConfig.id === 'n8n') {
      throw new InputError('The selected AI provider is not configured on this server.', 503);
    }
    const book = await db.book.findUnique({
      where: { id: parsed.data.bookId },
      include: { units: { orderBy: { ordinal: 'asc' }, select: { location: true, text: true } } },
    });
    if (!book || book.status !== 'ready') throw new InputError('Choose a book that has finished extracting.');
    const excerpts = sampleBookExcerpts(book.units);
    if (!excerpts.length) throw new InputError('This book has no readable text.');
    const sampledChars = excerpts.reduce((sum, item) => sum + item.text.length, 0);
    let recommendation;
    try {
      recommendation = await requestPresetRecommendation(fastConfig, { title: book.title, author: book.author }, excerpts);
    } catch (error) {
      if (error instanceof ProviderError) throw new InputError(error.message, 502);
      throw error;
    }
    const targetPreset = fastConfig.presets.find(item => item.id === recommendation.preset) ?? fastConfig.presets[1] ?? fastConfig.presets[0];
    const response: AiPresetRecommendation = {
      provider: fastConfig.id,
      classifierModel: fastConfig.model,
      preset: recommendation.preset,
      recommendedModel: targetPreset.model,
      complexity: recommendation.complexity,
      reason: recommendation.reason,
      sampledChars,
      excerptCount: excerpts.length,
    };
    return privateJson(response);
  } catch (error) {
    return apiError(error);
  }
}
