import { InputError } from '../local-api';
import { aiProviderIdSchema, type AiPresetId, type AiProviderId } from './contracts';
import type { AiConfig, PublicAiPreset, PublicAiProvider } from './types';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';
const DEFAULT_CLAUDE_BASE_URL = 'https://api.anthropic.com';

export type ResolvedProviderConfig =
  | { id: 'gemini'; apiKey: string; model: string; baseUrl: string; destination: string; label: string; presets: PublicAiPreset[] }
  | { id: 'claude'; apiKey: string; model: string; baseUrl: string; destination: string; label: string; presets: PublicAiPreset[] }
  | { id: 'n8n'; endpoint: URL; token: string; destination: string; label: string; presets: PublicAiPreset[] };

function geminiPresets(): PublicAiPreset[] {
  const balanced = (process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL).slice(0, 120);
  return [
    { id: 'fast', label: 'Fast & economical', model: 'gemini-3.5-flash-lite', summary: 'Lowest cost for lighter guides and quick scans.' },
    { id: 'balanced', label: 'Balanced', model: balanced, summary: 'Everyday balance of speed, cost, and study quality.' },
    { id: 'deep', label: 'Deep academic', model: 'gemini-4-carbon', summary: 'Strongest reasoning for dense textbooks, proofs, and nuanced tradeoffs.' },
  ];
}

function claudePresets(): PublicAiPreset[] {
  const balanced = (process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_CLAUDE_MODEL).slice(0, 120);
  return [
    { id: 'fast', label: 'Fast & economical', model: 'claude-haiku-5-5', summary: 'Lowest cost for lighter guides and quick scans.' },
    { id: 'balanced', label: 'Balanced', model: balanced, summary: 'Strong pedagogical clarity and applied scenarios.' },
    { id: 'deep', label: 'Deep academic', model: 'claude-opus-5-5', summary: 'Strongest Claude reasoning for dense academic and CS texts.' },
  ];
}

function parseEndpoint(raw: string, invalidMessage: string, schemeMessage: string): URL {
  let endpoint: URL;
  try { endpoint = new URL(raw); } catch { throw new InputError(invalidMessage, 503); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  if (endpoint.username || endpoint.password || (endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:'))) {
    throw new InputError(schemeMessage, 503);
  }
  return endpoint;
}

function pickPresetModel(presets: PublicAiPreset[], preset?: AiPresetId): string {
  const chosen = presets.find(item => item.id === (preset ?? 'balanced')) ?? presets[1] ?? presets[0];
  return chosen.model;
}

function resolveGemini(preset?: AiPresetId): ResolvedProviderConfig | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (!apiKey) return null;
  const presets = geminiPresets();
  const model = pickPresetModel(presets, preset);
  const rawBase = process.env.GEMINI_API_BASE_URL?.trim() || DEFAULT_GEMINI_BASE_URL;
  const endpoint = parseEndpoint(
    rawBase,
    'The Gemini API base URL is invalid. Update the server configuration.',
    'Use HTTPS for the Gemini API base URL, or HTTP on localhost without embedded credentials.',
  );
  const baseUrl = endpoint.toString().replace(/\/+$/, '');
  return { id: 'gemini', apiKey, model, baseUrl, destination: endpoint.origin, label: `Google Gemini (${model})`, presets };
}

function resolveClaude(preset?: AiPresetId): ResolvedProviderConfig | null {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  const presets = claudePresets();
  const model = pickPresetModel(presets, preset);
  const rawBase = process.env.ANTHROPIC_API_BASE_URL?.trim() || DEFAULT_CLAUDE_BASE_URL;
  const endpoint = parseEndpoint(
    rawBase,
    'The Anthropic API base URL is invalid. Update the server configuration.',
    'Use HTTPS for the Anthropic API base URL, or HTTP on localhost without embedded credentials.',
  );
  const baseUrl = endpoint.toString().replace(/\/+$/, '');
  return { id: 'claude', apiKey, model, baseUrl, destination: endpoint.origin, label: `Anthropic Claude (${model})`, presets };
}

function resolveN8n(): ResolvedProviderConfig | null {
  const url = process.env.N8N_WEBHOOK_URL?.trim();
  const token = process.env.N8N_WEBHOOK_TOKEN?.trim();
  const provider = process.env.N8N_AI_PROVIDER?.trim();
  if (!url || !token || !provider) return null;
  const endpoint = parseEndpoint(
    url,
    'The n8n webhook URL is invalid. Update the server configuration.',
    'Use HTTPS for remote n8n, or HTTP on localhost. Keep credentials in the server token setting.',
  );
  if (token.length < 24) throw new InputError('Set a webhook token of at least 24 characters.', 503);
  return { id: 'n8n', endpoint, token, destination: endpoint.origin, label: provider.slice(0, 150), presets: [] };
}

function configuredProviders(preset?: AiPresetId): { providers: ResolvedProviderConfig[]; error: string | null } {
  const resolvers: (() => ResolvedProviderConfig | null)[] = [
    () => resolveGemini(preset),
    () => resolveClaude(preset),
    () => resolveN8n(),
  ];
  const providers: ResolvedProviderConfig[] = [];
  let firstError: string | null = null;
  for (const resolve of resolvers) {
    try {
      const config = resolve();
      if (config) providers.push(config);
    } catch (error) {
      if (!firstError) firstError = error instanceof InputError ? error.message : 'An AI provider configuration is invalid.';
    }
  }
  return { providers, error: firstError };
}

function preferredDefault(providers: ResolvedProviderConfig[]): ResolvedProviderConfig | null {
  if (!providers.length) return null;
  const envDefault = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (envDefault) {
    const parsed = aiProviderIdSchema.safeParse(envDefault);
    if (!parsed.success) throw new InputError('Set AI_PROVIDER to gemini, claude, or n8n.', 503);
    const chosen = providers.find(item => item.id === parsed.data);
    if (chosen) return chosen;
  }
  return providers[0];
}

export function generationConfig(requested?: AiProviderId, preset?: AiPresetId): ResolvedProviderConfig | null {
  if (requested === 'gemini') return resolveGemini(preset);
  if (requested === 'claude') return resolveClaude(preset);
  if (requested === 'n8n') return resolveN8n();
  const { providers, error } = configuredProviders(preset);
  if (!providers.length) {
    if (error) throw new InputError(error, 503);
    return null;
  }
  return preferredDefault(providers);
}

function toPublicProvider(config: ResolvedProviderConfig): PublicAiProvider {
  const fastPreset = config.presets.find(item => item.id === 'fast') ?? null;
  return {
    id: config.id,
    label: config.id === 'gemini' ? 'Google Gemini' : config.id === 'claude' ? 'Anthropic Claude' : config.label,
    destination: config.destination,
    model: config.id === 'n8n' ? null : config.model,
    defaultPreset: config.presets.length ? 'balanced' : null,
    classifierModel: fastPreset?.model ?? null,
    presets: config.presets,
  };
}

export function publicGenerationConfig(): AiConfig {
  try {
    const { providers, error } = configuredProviders();
    const active = preferredDefault(providers);
    if (!active) {
      return {
        configured: false,
        destination: null,
        provider: null,
        defaultProvider: null,
        providers: [],
        message: error ?? 'Set GEMINI_API_KEY, ANTHROPIC_API_KEY, or the optional n8n webhook settings in .env.local, then restart Commonplace.',
      };
    }
    return {
      configured: true,
      destination: active.destination,
      provider: active.label,
      defaultProvider: active.id,
      providers: providers.map(toPublicProvider),
      message: null,
    };
  } catch (error) {
    return {
      configured: false,
      destination: null,
      provider: null,
      defaultProvider: null,
      providers: [],
      message: error instanceof InputError ? error.message : 'The AI configuration is unavailable.',
    };
  }
}
