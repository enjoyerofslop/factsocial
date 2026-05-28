# factSocial

A browser extension for **Firefox** and **Chrome** that adds a **Fact-check** button to every post on [Threads](https://www.threads.net) and [Bluesky](https://bsky.app). Clicking it sends the post text to an LLM you control — either a model running locally in [LM Studio](https://lmstudio.ai), or any model on [OpenRouter](https://openrouter.ai) — which optionally calls a `web_search` tool to verify time-sensitive claims, then returns a structured verdict that renders inline under the post.

The point: keep the entire fact-checking workflow in your hands, with full transparency about what was searched, what sources were used, and how the verdict was reached.

**Website:** [factsocial.download](https://factsocial.download) · **Privacy policy:** [factsocial.download/privacy.html](https://factsocial.download/privacy.html) · **How it works:** [factsocial.download/how-it-works.html](https://factsocial.download/how-it-works.html)

---

## Status

| Browser | Store listing | Direct install |
|---|---|---|
| Firefox 115+ | Mozilla Add-ons review pending | [Mozilla-signed `.xpi`](site/factsocial-0.1.1.xpi) |
| Chrome 116+ | Chrome Web Store review submitted | Load unpacked from [`factsocial-chrome-0.3.0.zip`](factsocial-chrome-0.3.0.zip) |

Both stores will get a one-click install button once review completes.

---

## Features

- **Inline fact-check button** injected next to Like / Reply / Repost on every Threads and Bluesky post.
- **Live progress card** while a check runs — shows which search queries fire, how many results each returned, and the top three result links per search.
- **Structured verdict** (True / MostlyTrue / Mixed / Misleading / False / Unverifiable / Opinion) with confidence score, summary, per-claim breakdown, caveats, and clickable source chips.
- **Calibrated confidence rubric.** Six bands tied to evidence quality (number, authority, freshness of sources) plus four anti-pattern caps that suppress overconfidence when the model skipped search, relied on a single weak source, or asserted precision its sources don't support.
- **Two LLM providers, one click apart:**
  - **LM Studio** — fully local, no API key, no usage cost, no third-party transmission of post content.
  - **OpenRouter** — cloud gateway to GPT-4o, Claude 3.5, Gemini 2.0, Llama 3.1, Qwen, and 200+ other models behind a single API key. Includes free models like `minimax/minimax-m2.5:free`.
- **Web search as a tool the model calls** when needed:
  - **DuckDuckGo** (Firefox only — no key, scraped HTML)
  - **Brave Search API** (cross-browser, free tier, key required)
  - **Tavily** (cross-browser, LLM-tuned, key required) — recommended on Chrome
- **Current date/time injected** into the system prompt so the model interprets "today" / "yesterday" / "this week" relative to *now* rather than its training cutoff.
- **Reasoning-model friendly** — strips `<think>` and `<reasoning>` blocks, falls back to `reasoning_content` when `content` is empty, retries with `response_format` removed if a model rejects schema enforcement.
- **Source backfill** — if the model uses search results but forgets to populate the `sources` field, the extension fills it from the actual search results that were fed to the model.
- **Optional vision support** — toggle on to send up to four post images alongside the text, so a vision-capable model (GPT-4o, Claude 3.5 Sonnet, Gemini 2.0 Flash, multimodal LM Studio models) can read screenshots, charts, and photos. URL pass-through by default; falls back to extension-side base64 fetch if the provider can't reach the CDN URL.

---

## Requirements

- **Firefox 115+** *or* **Chrome 116+** (also Edge, Brave, and other Chromium browsers in the Chrome lineage).
- **Either** of:
  - LM Studio with a tool-calling-capable model loaded (Qwen3-Instruct, Llama 3.1+, Mistral Large, etc.), local server running on port 1234 with CORS enabled, **or**
  - An OpenRouter account with an API key. Free models like `minimax/minimax-m2.5:free` work without adding credit.
- **Optional but recommended:** a Brave or Tavily API key for web search. On Chrome, web search requires Brave or Tavily (DuckDuckGo's HTML scraper needs the DOM, which Chrome MV3 service workers don't expose).

---

## Installation

### Firefox

**Option A — Mozilla-signed XPI** (works on stock Firefox release; AMO listing pending):

1. Download [`factsocial-0.1.1.xpi`](site/factsocial-0.1.1.xpi) (this repo) or from [factsocial.download](https://factsocial.download).
2. In Firefox, open `about:addons` → ⚙ → **Install Add-on From File…** and select the XPI. Or drag the file directly onto a Firefox window.

**Option B — Load Temporary Add-on** (development):

1. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on…**
2. Pick `manifest.json` from a clone of this repo. Stays loaded until Firefox restarts.

### Chrome (and Chromium-based browsers)

**Option A — Chrome Web Store** *(coming soon — listing in review)*

**Option B — Load unpacked** (works today):

1. Download [`factsocial-chrome-0.3.0.zip`](factsocial-chrome-0.3.0.zip) and unzip it somewhere (e.g. `~/factsocial-chrome`).
2. Visit `chrome://extensions`. Toggle **Developer mode** on (top right).
3. Click **Load unpacked** → pick the unzipped folder.

The same flow works for Microsoft Edge (`edge://extensions` → "Developer mode") and Brave (`brave://extensions`).

---

## Setup

After install, open the extension's preferences:

- **Firefox:** `about:addons` → factSocial → ⋯ → **Preferences**
- **Chrome:** `chrome://extensions` → factSocial → **Details** → scroll to **Extension options**

### LM Studio (local, no API key)

1. Open LM Studio and load a model that supports tool/function calling. Recommended:
   - Qwen3-Instruct family (30B-A3B, 14B, 7B) — `qwen/qwen3.5-9b` is a good default
   - Llama 3.1 70B Instruct or 8B Instruct
   - Mistral Large
2. Go to the **Local Server** tab and click **Start Server**.
3. Enable the **CORS** toggle in server settings.
4. In factSocial settings, leave provider on **LM Studio**. Defaults are correct: `http://localhost:1234/v1` and model `local-model` (LM Studio routes any model name to whichever model is currently loaded).
5. Click **Test connection** to confirm.

**About reasoning mode.** Qwen3 ships with thinking mode on by default. It works, but bigger context budgets are needed for the same answer. If verdicts come back empty or you see the cleanup-pass warning often, look for an `enable_thinking` toggle in LM Studio's model config and turn it off, or load a non-thinking variant.

### OpenRouter (cloud)

1. Get a key at [openrouter.ai/keys](https://openrouter.ai/keys) (no payment method required for free models).
2. In factSocial settings, switch **Provider** to **OpenRouter** and paste the key.
3. Choose a model. Free starting point: `minimax/minimax-m2.5:free`. Add credit at [openrouter.ai/credits](https://openrouter.ai/credits) when you want to upgrade.

**Model picks for fact-checking** (cost-quality tradeoff, in rough order):

| Model | Why | Cost (rough) |
|---|---|---|
| `minimax/minimax-m2.5:free` | Free starting point | $0 |
| `openai/gpt-4o-mini` | Reliable JSON-schema and tool-calling, fast | very low |
| `google/gemini-2.0-flash-001` | Fastest, cheapest paid option, decent freshness | very low |
| `anthropic/claude-3.5-haiku` | Fast Anthropic, good nuance | low |
| `anthropic/claude-3.5-sonnet` | Best reasoning | medium |
| `openai/gpt-4o` | Best OpenAI tool-use | medium |

### Web search

Off by default until you save settings. Once enabled, the model can call `web_search` during a fact-check.

- **Tavily** (recommended): get a key at [tavily.com](https://tavily.com). Free tier is 1,000 queries/month, results are ranked specifically for LLM consumption. Works on both Firefox and Chrome.
- **Brave Search**: get a key at [brave.com/search/api](https://brave.com/search/api). Free tier is 2,000 queries/month. Works on both browsers.
- **DuckDuckGo**: no key required, uses HTML scraping. **Firefox only** — Chrome MV3 service workers don't have access to `DOMParser`, which is needed to parse DDG's HTML. The extension hides this option in Chrome's settings dropdown.

Use **Test search** in settings to verify before fact-checking.

---

## How it works

### High level

1. Content scripts on `threads.net` / `threads.com` / `bsky.app` find every visible post via three independent strategies (article tags, `data-pressable-container` attrs, walking up from `/post/<id>` links). Detection is deduped at the action-row level so each post gets exactly one button.
2. Click → text is extracted from the post's longest body element (skipping usernames, timestamps, action labels) and shipped to the background script over a `runtime.connect` port.
3. Background calls the LLM provider's `/chat/completions` endpoint with:
   - The user's system prompt + a current-date/time/timezone block.
   - The post text wrapped in triple quotes.
   - A `web_search` tool definition (if web search is enabled).
   - `response_format: json_schema` matching the verdict schema (dropped during tool-calling rounds; re-enforced on the final answer).
4. While the model loops between tool calls and final answer, the background streams progress events back to the content script over the port: `start`, `model_call`, `search_start`, `search_done`, `heartbeat`, `done`. The live card on the page updates in real time.
5. When the model returns its final JSON, the result card replaces the live card.

For a deeper walkthrough including the full system prompt and verdict-schema explanation, see [factsocial.download/how-it-works.html](https://factsocial.download/how-it-works.html).

### Data flow

```
post DOM ──► content script ──► background script ──┬──► LM Studio /v1/chat/completions  (local)
                                                    └──► OpenRouter /api/v1/chat/completions
                                                                   │
                                                          tool_call?│
                                                                   ▼
                                                    ┌──► DuckDuckGo (FF only) / Brave / Tavily
                                                    │
                                                    └──► back to LLM with tool results
                                                                   ▼
                                                    final JSON ──► content script ──► result card
```

### Verdict schema

```json
{
  "verdict": "True | MostlyTrue | Mixed | Misleading | False | Unverifiable | Opinion",
  "confidence": 0,
  "summary": "...",
  "claims": [{ "claim": "...", "assessment": "..." }],
  "caveats": "...",
  "sources": [{ "title": "...", "url": "..." }]
}
```

Strict JSON-schema enforcement is requested from any provider that supports it. For models that don't (some quantized GGUFs), the extension falls back to prompt-only JSON instructions and a tolerant parser that handles JSON wrapped in `<think>` blocks, fenced code, or trailing prose.

---

## Privacy

Two principles drive the design:

1. **You choose where your data goes.** With LM Studio selected, the post text never leaves your machine. With OpenRouter selected, it goes to OpenRouter and from there to whichever model you picked. Same applies to search queries.
2. **No telemetry.** The extension itself doesn't have a server, doesn't phone home, and doesn't include any analytics. The only network traffic the extension generates is what you see on the live card: requests to your LLM provider and your search provider.

What gets sent where:

| Data | Sent to | When |
|---|---|---|
| Post text (the body of the post you click Fact-check on) | LM Studio (localhost) **or** OpenRouter | On click |
| Post images (only if **Send post images to the model** is enabled) | LM Studio (localhost) **or** OpenRouter, as `image_url` content blocks. URLs from `cdninstagram.com` / `fbcdn.net` / `cdn.bsky.app` pass through directly; if the provider fails to fetch one, the extension fetches it locally and sends the bytes as base64. | On click, when the toggle is on |
| Search queries derived from the post | DuckDuckGo / Brave / Tavily | When the model calls `web_search` |
| Your API keys | Stored in `browser.storage.local` only; sent to their respective providers in the `Authorization` / `X-Subscription-Token` headers | On every request |
| Your settings | Stored in `browser.storage.local` only — never transmitted | n/a |

The AMO and Chrome Web Store submissions both declare `websiteContent` and `searchTerms` data categories.

The **website** at factsocial.download is a separate static site that uses Google Analytics 4 to count visitors. The extension does not. See [factsocial.download/privacy.html](https://factsocial.download/privacy.html) for the full disclosure.

---

## Project layout

```
factsocial/
├── manifest.json              MV2 manifest for Firefox (persistent background page)
├── manifest.chrome.json       MV3 manifest for Chrome (service worker)
├── background.js              LLM provider routing, tool-call loop, search providers,
│                              cross-browser via webextension-polyfill + importScripts
├── prompts/
│   ├── system-prompt.js       The default fact-checker prompt as a JS const
│   └── system-prompt.md       The same prompt as Markdown (for paste-into-settings testing)
├── content/
│   ├── shared.js              Button factory, live card, port streaming, result rendering
│   ├── threads.js             Threads post detection (article + pressable + post-link strategies)
│   └── bluesky.js             Bluesky post detection (data-testid based)
├── ui/
│   ├── styles.css             Injected styles for button, live card, verdict card, source chips
│   ├── options.html           Settings page markup
│   ├── options.css            Settings page styles
│   └── options.js             Settings load/save + Test connection / Test search
├── lib/
│   └── browser-polyfill.js    Mozilla webextension-polyfill (no-op on Firefox, exposes
│                              browser.* on Chrome)
├── icons/
│   ├── icon.svg               Source vector icon (Firefox uses this)
│   └── icon-{16,32,48,128}.png  PNG icons for Chrome (which doesn't render SVG)
├── site/                      The static splash site at factsocial.download
│   ├── index.html
│   ├── how-it-works.html
│   ├── privacy.html
│   ├── icon.png, og.png       Site favicon and OG card
│   ├── _headers               Cloudflare Pages MIME-type rules for the .xpi
│   ├── sitemap.xml, robots.txt
│   └── factsocial-0.1.1.xpi   Mozilla-signed extension hosted for direct install
├── factsocial-chrome-0.3.0.zip  Chrome dev install bundle
├── Makefile                   Build targets: firefox / chrome / clean
└── LICENSE                    MIT
```

---

## Building from source

```bash
# Firefox XPI (manifest.json + everything for MV2)
make firefox
# → produces factsocial-0.2.0.xpi

# Chrome ZIP (manifest.chrome.json renamed to manifest.json + everything for MV3)
make chrome
# → produces factsocial-chrome-0.3.0.zip

# Both at once
make all

# Clean built artifacts
make clean
```

Bump `VERSION` at the top of the `Makefile` to change the output filenames; `manifest.json` and `manifest.chrome.json` should be bumped to match.

---

## Development

### Edit-reload loop

**Firefox:**

1. `about:debugging` → This Firefox → **Load Temporary Add-on…** → pick `manifest.json`.
2. Edit code.
3. Click **Reload** next to factSocial in `about:debugging`.
4. Refresh the Threads or Bluesky tab to pick up content-script changes.

**Chrome:**

1. `chrome://extensions` → toggle **Developer mode** → **Load unpacked** → pick the project root.
   - Chrome looks for `manifest.json` at the root, but ours is the Firefox MV2 one. Either temporarily rename `manifest.chrome.json` → `manifest.json` while developing on Chrome, or run `make chrome` and load the `build/chrome/` folder it creates.
2. Edit code.
3. Click the 🔄 reload icon on the extension's card.
4. Refresh the Threads or Bluesky tab.

For background-script-only changes, the reload step alone is enough — no tab refresh needed.

### Inspecting the background

- **Firefox:** `about:debugging` → factSocial → **Inspect**. Console tab.
- **Chrome:** `chrome://extensions` → factSocial → **Service worker** link → opens DevTools.

The factCheck loop and port handler use `console.error("[factSocial] …", err)` so unexpected failures leave a stack trace prefixed with `[factSocial]`.

### Inspecting content scripts

Open DevTools on the Threads or Bluesky page itself (F12). The content scripts run in an isolated world but their `console.log` calls show up in the regular page console.

### Bumping versions

Edit `version` in BOTH `manifest.json` and `manifest.chrome.json`, plus `VERSION` in the `Makefile`. AMO and Chrome Web Store both require monotonically increasing versions for re-submissions.

### Adding a new LLM provider

Provider routing lives in `resolveLlmEndpoint(settings)` in `background.js`. To add another OpenAI-compatible provider:

1. Add `<provider>BaseUrl`, `<provider>Model`, `<provider>ApiKey` to `DEFAULTS`.
2. Add a branch to `resolveLlmEndpoint` returning `{ url, modelsUrl, model, headers, providerLabel }`.
3. Add the provider to the `<select id="llmProvider">` in `ui/options.html` and the conditional fields in the form.
4. Wire it through `fillForm` / `readForm` in `ui/options.js`.
5. Add the host to `host_permissions` in *both* `manifest.json` and `manifest.chrome.json`.

Same shape works for Together, Groq, Anthropic direct, Mistral La Plateforme, etc.

### Adding a new search provider

`webSearch(query, numResults, settings)` in `background.js` switches on `settings.searchProvider`. Add a branch and a `searchYourProvider(query, numResults, apiKey)` function returning `{ results: [{ title, url, snippet }] }`. Add the host to both manifests.

If the new provider returns HTML rather than JSON, gate the parsing path with `typeof DOMParser === "undefined"` — Chrome MV3 service workers can't parse HTML.

### Cross-browser concerns

- `background.js` works in both contexts. The first executable line (`if (typeof importScripts === "function")`) discriminates: in Chrome's MV3 service worker, `importScripts` is defined and pulls in the polyfill + prompt; in Firefox MV2's persistent background page, `importScripts` is undefined and the manifest's `background.scripts` array loads them instead.
- The `IS_SERVICE_WORKER` runtime flag (set near the top of `background.js`) gates Chrome-specific code: the `chrome.alarms` keepalive during fact-checks, the `action.onClicked → openOptionsPage` wiring, and the DDG-unavailable signal sent to the options page via `caps.ddgAvailable`.
- The webextension-polyfill at `lib/browser-polyfill.js` is loaded into every context (background, content scripts, options page). On Firefox where `browser.*` is native, it's a no-op. On Chrome it wraps `chrome.*` to expose a Promise-based `browser.*`, so the rest of the code is identical.

---

## Known limitations

- **Threads' DOM is unstable.** Detection uses three strategies and a fallback, but if Meta ships a major UI overhaul, the selectors may need updates.
- **DuckDuckGo HTML scraping is Firefox-only** because Chrome MV3 service workers don't expose `DOMParser`. Brave or Tavily are the recommended cross-browser options.
- **Chrome MV3 service workers can suspend during long fact-checks.** Mitigated by an active runtime port plus a `chrome.alarms` keepalive started for each fact-check, but not guaranteed if Chrome decides to terminate the worker for memory pressure. If you see the silent-disconnect error, retry; the heartbeat usually wins.
- **No video understanding.** Vision-capable models can read images attached to a post when **Send post images to the model** is enabled, but video frames aren't extracted. Posts that are mostly video get fact-checked on the text only.
- **Local-only LLMs without internet access** can't verify novel current-events claims, only assess them against weights. Use OpenRouter, or enable web search to give a local model browsing power via the `web_search` tool.

---

## Contributing

Issues and pull requests welcome. The codebase is small (~1500 LOC across a handful of files) and intentionally readable.

A few areas that could use help:

- **More social platforms** — the architecture (content scripts per platform + shared rendering) makes it straightforward to add Mastodon, X/Twitter, Reddit, etc. The Threads detection in `content/threads.js` is a good template for sites with frequently-changing DOM; the Bluesky detection in `content/bluesky.js` shows the easier path when the site exposes stable `data-testid` attributes.
- **More LLM providers** — Anthropic direct API, OpenAI direct, Groq, Together, etc. See *Adding a new LLM provider* above.

---

## License

[MIT](LICENSE)
