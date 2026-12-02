# Direct AI book learning (Gemini & Claude)

Commonplace can analyze a selected book directly through the **Google Gemini API** (`@google/genai` Interactions API), the **Anthropic Claude API** (`@anthropic-ai/sdk` Messages API), or the optional **local n8n webhook** fallback.

You can configure one provider or multiple providers at once. When more than one provider is configured, **AI Workspace** displays an **AI provider** selector so you can choose which provider handles each analysis step.

## Setup

Add one or both API keys to ignored `.env.local` (see [.env.ai.example](../.env.ai.example)), then restart Commonplace (`npm run dev` or `npm start`):

```sh
# Google Gemini API
GEMINI_API_KEY=your-key-here
# GEMINI_MODEL=gemini-4-hydrogen   # optional (default)

# Anthropic Claude API
ANTHROPIC_API_KEY=your-key-here
# ANTHROPIC_MODEL=claude-sonnet-5-5 # optional (default)

# Optional default when multiple providers are configured: gemini, claude, or n8n
# AI_PROVIDER=gemini
```

### Model presets

For direct API providers, **AI Workspace** includes a **Model preset** selector so you can pick the right speed/depth tradeoff per analysis step without editing `.env.local`:

| Preset | Google Gemini | Anthropic Claude | Best for |
| --- | --- | --- | --- |
| **Fast & economical** | `gemini-3.5-flash-lite` | `claude-haiku-5-5` | Lighter guides, quick scans, lowest cost |
| **Balanced** *(default)* | `gemini-4-hydrogen` *(or `GEMINI_MODEL`)* | `claude-sonnet-5-5` *(or `ANTHROPIC_MODEL`)* | Everyday technical books and applied scenarios |
| **Deep academic** | `gemini-4-carbon` | `claude-opus-5-5` | Dense textbooks, proofs, systems internals, and nuanced tradeoffs |

Switching providers or presets resets the consent checkbox so you always confirm the exact model and destination before text is sent.

#### Optional preset recommendation

If you are unsure which tier fits a book, choose **Recommend preset for this book…** and confirm sending up to **3 short sample excerpts** (beginning, middle, end; at most 4,500 characters total) to the active provider's fast classifier model (`gemini-3.5-flash-lite` or `claude-haiku-5-5`). Commonplace displays the observed complexity and a short rationale, pre-selects the suggested preset, and resets the main consent box—it never starts book analysis automatically.

### Default provider priority

When `AI_PROVIDER` is not set, Commonplace defaults to the first configured provider in this order:

1. **Google Gemini** (`GEMINI_API_KEY` or `GOOGLE_API_KEY`)
2. **Anthropic Claude** (`ANTHROPIC_API_KEY`)
3. **Optional local n8n webhook** (`N8N_WEBHOOK_URL`, `N8N_WEBHOOK_TOKEN`, `N8N_AI_PROVIDER`) — see [docs/n8n-ai.md](n8n-ai.md)

## Safety, privacy, and cost controls

- **Secrets stay on the server:** `/api/ai/config` returns only readiness, provider labels, and destination origins—never API keys or tokens.
- **Explicit per-step consent:** Every start or continuation requires checking the consent box naming the exact destination and provider. Switching providers resets consent.
- **Bounded work:** Text is split into reading-order chunks of up to 5,000 characters (250-character overlap), sent in batches of at most 2 chunks. Each step runs at most 12 chunks (6 model calls) and pauses for your review before continuing.
- **No silent retries:** Automatic SDK retries are disabled (`retries: { strategy: 'none' }` on Gemini, `maxRetries: 0` on Claude) so a failed call never incurs extra model charges without your action.
- **Minimal server retention:** Gemini requests pass `store: false` to opt out of server-side interaction storage. Only the selected book's text and title/author are sent—never your notes, progress, or other books.
- **Source-grounded validation:** Both providers use structured JSON Schema output, and Commonplace re-validates every quotation as an exact unique substring against SQLite before creating an editable draft. Freshness checks remain off. Only drafts you explicitly review and accept enter **Practice → Practice from your books** and **Review**.
