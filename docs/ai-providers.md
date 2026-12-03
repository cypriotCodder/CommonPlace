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

### 2-stage tiered whole-book workflow (default for Gemini & Claude)

For direct API providers, **AI Workspace** runs a cost-effective **2-stage tiered workflow**:

1. **Stage 1 — Fast discovery & cross-book ranking:** Scans reading-order chunks (up to 4 chunks per call, 200 chunks / 50 calls per consented step—completing most books in a single uninterrupted pass, with Pause available anytime) using the active provider's fast model (`gemini-3.5-flash-lite` or `claude-haiku-5-5`). Every discovered passage is re-verified as an exact unique substring against SQLite. When Stage 1 completes with more than 3 discoveries, 1 compact metadata-only fast-model call ranks ideas across the whole book and unselects near-duplicates without altering any quotation.
2. **Local curation:** Review discovered ideas ranked by priority (**Essential**, **Useful**, **Optional**), inspect verified quotes and original source context locally, and check or uncheck which ideas you want study material for.
3. **Stage 2 — Deep practice & recall generation:** Generates applied practice scenarios and active-recall flashcards **only for your selected ideas** (2 ideas per call, up to 24 ideas / 12 calls per consented step) using your chosen Stage 2 **Model preset** (`Balanced`, `Deep academic`, or `Fast & economical`) with server-verified quotes and bounded surrounding source context (±1,200 characters).

If Stage 1 is paused mid-book with verified discoveries, you can either continue scanning or generate provisional Stage 2 drafts from the discoveries found so far. Legacy single-stage runs and the optional **n8n** webhook fallback continue to use single-stage 2-chunk batches.

### Model presets (Stage 2)

For direct API providers, **AI Workspace** includes a **Stage 2 model preset** selector so you can pick the right speed/depth tradeoff for study material generation without editing `.env.local`:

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
- **Bounded work:** In tiered mode, Stage 1 scans reading-order chunks of up to 5,000 characters (250-character overlap) in batches of 4 chunks (at most 200 chunks / 50 fast calls per consented step, plus 1 compact cross-book ranking call when > 3 ideas are found), and Stage 2 generates drafts in batches of 2 selected ideas (at most 24 ideas / 12 calls per consented step) with ±1,200 characters of surrounding context. Single-stage / n8n runs use 2 chunks per call (at most 12 chunks / 6 calls per step).
- **No silent retries:** Automatic SDK retries are disabled (`retries: { strategy: 'none' }` on Gemini, `maxRetries: 0` on Claude) so a failed call never incurs extra model charges without your action.
- **Minimal server retention:** Gemini requests pass `store: false` to opt out of server-side interaction storage. Only the selected book's text and title/author are sent—never your notes, progress, or other books.
- **Source-grounded validation:** Both providers use structured JSON Schema output, and Commonplace re-validates every quotation as an exact unique substring against SQLite before creating an editable draft. Freshness checks remain off. Only drafts you explicitly review and accept enter **Practice → Practice from your books** and **Review**.
