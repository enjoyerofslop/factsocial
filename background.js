// background.js - factSocial
// Receives fact-check requests from content scripts and forwards them
// to a locally running LM Studio server via the OpenAI-compatible API.
// Optionally exposes a web_search tool the model can call to verify claims.
//
// Cross-browser loading:
//   Firefox MV2: manifest.json's `background.scripts` array loads
//                lib/browser-polyfill.js + prompts/system-prompt.js + this file
//                in order, sharing the same persistent background page.
//   Chrome  MV3: manifest.chrome.json declares this file as the service_worker.
//                Service workers can't list multiple scripts, so we use
//                importScripts() to pull in the polyfill and the prompt below.
//                The polyfill exposes `browser.*` so the rest of the file is
//                identical across browsers.
// `importScripts` is only defined inside Worker/ServiceWorker contexts.
// Firefox MV2 background pages (regular HTML documents) won't have it; they
// load the polyfill + prompt via `background.scripts` in manifest.json. Any
// service-worker context (Chrome MV3, future Firefox MV3) needs to pull both
// files in here. We always load the polyfill — recent Chrome ships a native
// `browser` namespace, but the polyfill is a no-op in that case (it checks
// for an existing `globalThis.browser` and skips registration).
if (typeof importScripts === "function") {
  importScripts("lib/browser-polyfill.js", "prompts/system-prompt.js");
}

// Detect runtime context for browser-specific behavior (DDG availability,
// keepalive strategy, etc.). True if we're running in a service-worker SW
// context (Chrome MV3) rather than a persistent background page (Firefox MV2).
const IS_SERVICE_WORKER = typeof ServiceWorkerGlobalScope !== "undefined" &&
  typeof self !== "undefined" && self instanceof ServiceWorkerGlobalScope;

const DEFAULTS = {
  // LLM provider selection
  llmProvider: "lmstudio", // "lmstudio" | "openrouter"

  // LM Studio (local) config
  lmStudioBaseUrl: "http://localhost:1234/v1",
  lmStudioModel: "local-model",

  // OpenRouter (cloud) config
  openRouterApiKey: "",
  openRouterModel: "openai/gpt-4o-mini",
  openRouterBaseUrl: "https://openrouter.ai/api/v1",

  // Generation params (shared)
  temperature: 0.2,
  maxTokens: 2048,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,

  // Web search
  webSearchEnabled: true,
  // DDG is the no-API-key default on Firefox where DOMParser is available.
  // On Chrome's MV3 service worker it isn't, so default to Tavily there —
  // users who haven't configured anything yet still get a working setup
  // (provided they paste a Tavily key) without having to first discover
  // why DDG returned an error.
  searchProvider: IS_SERVICE_WORKER ? "tavily" : "duckduckgo",
  searchApiKey: "",
  searchMaxResults: 5,
};

const MAX_TOOL_ITERATIONS = 6; // upper bound on tool-call rounds per fact-check
const LLM_TIMEOUT_MS = 90_000; // any one /chat/completions request
const SEARCH_TIMEOUT_MS = 20_000; // any one search-provider request

// fetch() but it rejects with a clear "timed out" error after `ms`.
async function fetchWithTimeout(url, opts, ms) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ac.signal });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error(`Request timed out after ${Math.round(ms / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function getSettings() {
  const stored = await browser.storage.local.get();
  // Migrate legacy keys (baseUrl/model) into the new lmStudio* keys.
  // This keeps users on existing installs working without re-configuring.
  if (stored.baseUrl && !stored.lmStudioBaseUrl) {
    stored.lmStudioBaseUrl = stored.baseUrl;
  }
  if (stored.model && !stored.lmStudioModel) {
    stored.lmStudioModel = stored.model;
  }
  return { ...DEFAULTS, ...stored };
}

// Resolve provider-specific endpoint, model, and headers from settings.
function resolveLlmEndpoint(settings) {
  const provider = settings.llmProvider || "lmstudio";
  if (provider === "openrouter") {
    if (!settings.openRouterApiKey) {
      return {
        error:
          "OpenRouter is selected but no API key is set. Add one in factSocial settings (or switch back to LM Studio).",
      };
    }
    const base = (settings.openRouterBaseUrl || "https://openrouter.ai/api/v1").replace(
      /\/+$/,
      ""
    );
    return {
      url: `${base}/chat/completions`,
      modelsUrl: `${base}/models`,
      model: settings.openRouterModel || "openai/gpt-4o-mini",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.openRouterApiKey}`,
        // Recommended OpenRouter headers; harmless if ignored.
        "HTTP-Referer": "https://github.com/factsocial",
        "X-Title": "factSocial",
      },
      providerLabel: "OpenRouter",
    };
  }
  // Default: LM Studio
  const base = (settings.lmStudioBaseUrl || "http://localhost:1234/v1").replace(/\/+$/, "");
  return {
    url: `${base}/chat/completions`,
    modelsUrl: `${base}/models`,
    model: settings.lmStudioModel || "local-model",
    headers: { "Content-Type": "application/json" },
    providerLabel: "LM Studio",
  };
}

browser.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "factcheck") return factCheck(msg.text);
  if (msg.type === "test-connection") return testConnection();
  if (msg.type === "test-search") return testSearch(msg.query || "test");
  if (msg.type === "get-defaults") {
    return Promise.resolve({
      defaults: DEFAULTS,
      caps: {
        // Chrome MV3 service workers can't run DOMParser, so we can't scrape
        // DuckDuckGo HTML results there. The options page reads this flag and
        // hides the DDG option in the search-provider dropdown.
        ddgAvailable: !IS_SERVICE_WORKER,
        runtime: IS_SERVICE_WORKER ? "service_worker" : "background_page",
      },
    });
  }
});

// Port-based fact-check: lets the content script receive progress events
// (model_call, search_start, search_done, analyzing, done) while the
// fact-check runs. Disconnects when finished.
browser.runtime.onConnect.addListener((port) => {
  if (port.name !== "factcheck") return;
  let started = false;
  port.onMessage.addListener(async (msg) => {
    if (started) return;
    if (!msg || msg.type !== "factcheck") return;
    started = true;
    const send = (m) => {
      try {
        port.postMessage(m);
      } catch (_) {
        /* port already closed */
      }
    };
    const stopKeepalive = startChromeKeepalive();
    try {
      const response = await factCheck(msg.text, (event) => {
        send({ type: "progress", ...event });
      });
      send({ type: "result", response });
    } catch (err) {
      console.error("[factSocial] port handler caught:", err);
      send({ type: "error", error: err?.message || String(err) });
    } finally {
      stopKeepalive();
    }
    try {
      port.disconnect();
    } catch (_) {}
  });
});

// ────────────────────────────────────────────────────────────────────────────
//  JSON schema for the final answer
// ────────────────────────────────────────────────────────────────────────────
const FACTCHECK_SCHEMA = {
  type: "object",
  properties: {
    verdict: {
      type: "string",
      enum: ["True", "MostlyTrue", "Mixed", "Misleading", "False", "Unverifiable", "Opinion"],
    },
    confidence: { type: "integer", minimum: 0, maximum: 100 },
    summary: { type: "string" },
    claims: {
      type: "array",
      items: {
        type: "object",
        properties: {
          claim: { type: "string" },
          assessment: { type: "string" },
        },
        required: ["claim", "assessment"],
      },
    },
    caveats: { type: "string" },
    sources: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          url: { type: "string" },
        },
        required: ["title", "url"],
      },
    },
  },
  required: ["verdict", "confidence", "summary", "claims", "caveats", "sources"],
};

// ────────────────────────────────────────────────────────────────────────────
//  Tools the model can call
// ────────────────────────────────────────────────────────────────────────────
const WEB_SEARCH_TOOL = {
  type: "function",
  function: {
    name: "web_search",
    description:
      "Search the web for current information. Use this to verify factual claims, look up recent events, check statistics, or confirm details that may have changed since your training cutoff. Returns a list of results with title, URL, and a snippet.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "The search query." },
        num_results: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "How many results to return (default 5).",
        },
      },
      required: ["query"],
    },
  },
};

// ────────────────────────────────────────────────────────────────────────────
//  Main fact-check loop
// ────────────────────────────────────────────────────────────────────────────
async function factCheck(text, onProgress = () => {}) {
  // Resolve provider info up-front so every return value can carry it.
  const settings = await getSettings();
  const providerKey = settings.llmProvider || "lmstudio";
  const providerLabel = providerKey === "openrouter" ? "OpenRouter" : "LM Studio";
  const decorate = (r) => ({ ...r, providerLabel, providerKey });

  if (!text || typeof text !== "string") {
    return decorate({ ok: false, error: "No post text was provided." });
  }
  const ep = resolveLlmEndpoint(settings);
  if (ep.error) return decorate({ ok: false, error: ep.error });

  const url = ep.url;
  // Heartbeat: keeps the live card and the port active during long fetches.
  const heartbeat = startHeartbeat(onProgress);

  // Announce the provider/model so the live card and error hints can adapt.
  onProgress({
    phase: "start",
    providerLabel: ep.providerLabel,
    providerKey,
    model: ep.model,
  });

  try {
    const result = await factCheckCore(text, onProgress, ep, settings);
    return decorate(result);
  } catch (err) {
    console.error("[factSocial] factCheck threw:", err);
    return decorate({
      ok: false,
      error: (err?.message || String(err)) + " (background script error)",
    });
  } finally {
    heartbeat.stop();
  }
}

// Pulse a "still working" progress event every few seconds when no other
// progress has been emitted recently. This both gives the user visible motion
// during slow fetches and keeps the runtime port active so Firefox doesn't
// suspend the background event page mid-request.
function startHeartbeat(onProgress) {
  let lastProgressAt = Date.now();
  const wrappedSend = (e) => {
    lastProgressAt = Date.now();
    return e;
  };
  const interval = setInterval(() => {
    const idleMs = Date.now() - lastProgressAt;
    if (idleMs >= 6000) {
      try {
        onProgress({
          phase: "heartbeat",
          waitedMs: idleMs,
        });
      } catch (_) {}
    }
  }, 4000);
  return {
    stop: () => clearInterval(interval),
    note: wrappedSend,
  };
}

async function factCheckCore(text, onProgress, ep, settings) {
  const url = ep.url;

  const messages = [
    {
      role: "system",
      content: settings.systemPrompt + "\n\n" + buildTemporalContext(),
    },
    { role: "user", content: `Post to fact-check:\n\n"""\n${text}\n"""` },
  ];

  const useTools = !!settings.webSearchEnabled;
  let lastRaw = "";
  // When set true, the next iteration drops tools and forces a strict JSON
  // answer. Triggered when the model returns prose where we expected JSON.
  let forceFinal = false;
  // Accumulate every search result we feed the model — used to backfill
  // `sources` if the model omits them in its final JSON.
  const searchedResults = [];

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    const isLastIteration = iter === MAX_TOOL_ITERATIONS - 1;
    // Send tools while we still have iterations left for the model to use them.
    // On the very last pass, drop tools and force a strict JSON answer.
    const wantTools = useTools && !isLastIteration && !forceFinal;

    onProgress({
      phase: "model_call",
      iter,
      message:
        iter === 0
          ? `Asking ${ep.providerLabel}…`
          : forceFinal
          ? "Asking for the final JSON…"
          : "Continuing analysis…",
    });

    const body = {
      model: ep.model,
      messages,
      temperature: Number(settings.temperature) || 0.2,
      max_tokens: Number(settings.maxTokens) || 2048,
      stream: false,
    };
    if (wantTools) {
      body.tools = [WEB_SEARCH_TOOL];
      body.tool_choice = "auto";
    } else {
      // Final / non-tool turn: ask the server to enforce the schema.
      body.response_format = {
        type: "json_schema",
        json_schema: {
          name: "factcheck_result",
          strict: true,
          schema: FACTCHECK_SCHEMA,
        },
      };
    }

    let res;
    try {
      res = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: ep.headers,
          body: JSON.stringify(body),
        },
        LLM_TIMEOUT_MS
      );
    } catch (err) {
      const tail =
        ep.providerLabel === "OpenRouter"
          ? " — check your network connection and API key."
          : " — is LM Studio running on the configured URL with CORS enabled?";
      return {
        ok: false,
        error: (err?.message || String(err)) + tail,
      };
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      // If response_format on the no-tools turn isn't supported by the model,
      // retry the same turn without it.
      if (
        !wantTools &&
        res.status === 400 &&
        /response_format/i.test(detail)
      ) {
        delete body.response_format;
        const retry = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: ep.headers,
            body: JSON.stringify(body),
          },
          LLM_TIMEOUT_MS
        ).catch(() => null);
        if (retry && retry.ok) {
          res = retry;
        } else {
          return {
            ok: false,
            error: `${ep.providerLabel} returned HTTP ${res.status}${detail ? `: ${truncate(detail, 240)}` : ""}.`,
          };
        }
      } else {
        return {
          ok: false,
          error: `${ep.providerLabel} returned HTTP ${res.status}${detail ? `: ${truncate(detail, 240)}` : ""}.`,
        };
      }
    }

    const data = await res.json();
    const message = data?.choices?.[0]?.message ?? {};
    const finishReason = data?.choices?.[0]?.finish_reason;

    // ── Tool calls? Execute them and loop. ────────────────────────────────
    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (wantTools && toolCalls.length > 0) {
      // Append assistant turn (preserve tool_calls verbatim).
      messages.push({
        role: "assistant",
        content: message.content || "",
        tool_calls: toolCalls,
      });
      // Execute each tool call in series and append its result.
      for (const tc of toolCalls) {
        let parsedArgs = {};
        try {
          parsedArgs = JSON.parse(tc?.function?.arguments || "{}");
        } catch (_) {}
        const fnName = tc?.function?.name;
        if (fnName === "web_search") {
          onProgress({
            phase: "search_start",
            query: String(parsedArgs.query || ""),
          });
        }
        const result = await executeToolCall(tc, settings);
        if (fnName === "web_search") {
          const items = Array.isArray(result.results) ? result.results : [];
          for (const r of items) {
            if (r && r.url) searchedResults.push(r);
          }
          onProgress({
            phase: "search_done",
            query: String(parsedArgs.query || ""),
            count: items.length,
            results: items.slice(0, 3).map((r) => ({
              title: r.title || "",
              url: r.url || "",
            })),
            error: result.error || null,
          });
        }
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: fnName,
          content: JSON.stringify(result),
        });
      }
      continue; // next iteration
    }

    // ── No tool call — treat this turn as the final answer. ──────────────
    let raw =
      (typeof message.content === "string" && message.content) ||
      (typeof message.reasoning_content === "string" && message.reasoning_content) ||
      (typeof message.reasoning === "string" && message.reasoning) ||
      "";
    lastRaw = raw;

    const cleaned = stripThinkBlocks(raw).trim();
    const parsed = parseJsonLoose(cleaned);

    if (parsed) {
      // If the model didn't include sources but we actually performed searches,
      // backfill from those results so the user sees what was used.
      if (
        (!Array.isArray(parsed.sources) || parsed.sources.length === 0) &&
        searchedResults.length > 0
      ) {
        const seen = new Set();
        const fallback = [];
        for (const r of searchedResults) {
          if (!r.url || seen.has(r.url)) continue;
          seen.add(r.url);
          fallback.push({ title: r.title || r.url, url: r.url });
          if (fallback.length >= 6) break;
        }
        parsed.sources = fallback;
        parsed._sourcesBackfilled = true;
      }
      onProgress({ phase: "done" });
      return { ok: true, result: parsed, raw: cleaned };
    }

    if (!cleaned) {
      const hint =
        finishReason === "length"
          ? "The response was cut off (finish_reason=length). Try raising max_tokens in settings, or load a non-reasoning model."
          : "The model returned no content. If you're using a reasoning model, try raising max_tokens or disabling reasoning mode.";
      return { ok: false, error: hint };
    }

    // We got prose that didn't parse as JSON. If we still have iterations
    // left, push the model's reply into history and ask explicitly for a
    // clean JSON object on the next turn (no tools, schema enforced).
    if (!forceFinal && !isLastIteration) {
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content:
          "Now reply with ONLY the JSON object matching the required schema. " +
          "No prose, no thinking, no markdown fences, no comments — just the raw JSON. " +
          "Use the assessment you already wrote above.",
      });
      forceFinal = true;
      continue;
    }

    // Last-ditch: return raw so the user can see what came back.
    return { ok: true, result: null, raw: cleaned };
  }

  return {
    ok: true,
    result: null,
    raw: lastRaw,
    error: "Tool-call loop exceeded its iteration limit before producing an answer.",
  };
}

// ────────────────────────────────────────────────────────────────────────────
//  Tool execution
// ────────────────────────────────────────────────────────────────────────────
async function executeToolCall(toolCall, settings) {
  const fnName = toolCall?.function?.name;
  let args = {};
  try {
    args = JSON.parse(toolCall?.function?.arguments || "{}");
  } catch (_) {
    return { error: "Invalid tool arguments JSON." };
  }
  if (fnName === "web_search") {
    const query = String(args.query || "").trim();
    if (!query) return { error: "Empty query." };
    const n = clampInt(args.num_results, 1, 10, settings.searchMaxResults || 5);
    return await webSearch(query, n, settings);
  }
  return { error: `Unknown tool: ${fnName}` };
}

async function webSearch(query, numResults, settings) {
  const provider = settings.searchProvider || "duckduckgo";
  try {
    if (provider === "brave") return await searchBrave(query, numResults, settings.searchApiKey);
    if (provider === "tavily") return await searchTavily(query, numResults, settings.searchApiKey);
    // DuckDuckGo scrapes HTML and needs DOMParser, which Chrome MV3 service
    // workers don't expose. Detect at runtime and surface an actionable error
    // rather than silently failing.
    if (typeof DOMParser === "undefined") {
      return {
        error:
          "DuckDuckGo search isn't available in this browser (Chrome's MV3 " +
          "service workers can't parse HTML). Switch to Tavily or Brave " +
          "Search in factSocial settings — both return JSON and work " +
          "everywhere.",
      };
    }
    return await searchDuckDuckGo(query, numResults);
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

async function searchDuckDuckGo(query, numResults) {
  // Hit the HTML endpoint and parse results — no API key required.
  const res = await fetchWithTimeout(
    "https://html.duckduckgo.com/html/",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `q=${encodeURIComponent(query)}`,
    },
    SEARCH_TIMEOUT_MS
  );
  if (!res.ok) return { error: `DuckDuckGo HTTP ${res.status}` };
  const html = await res.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const out = [];
  const blocks = doc.querySelectorAll(".result, .web-result");
  for (const r of blocks) {
    const titleA = r.querySelector(".result__title a, .result__a, h2 a");
    if (!titleA) continue;
    let href = titleA.getAttribute("href") || "";
    // DDG wraps links: /l/?uddg=<encoded>&...
    const m = href.match(/[?&]uddg=([^&]+)/);
    if (m) {
      try {
        href = decodeURIComponent(m[1]);
      } catch (_) {}
    }
    if (href.startsWith("//")) href = "https:" + href;
    const snippetEl = r.querySelector(".result__snippet, .result-snippet");
    const snippet = (snippetEl ? snippetEl.textContent : "").trim();
    out.push({
      title: (titleA.textContent || "").trim(),
      url: href,
      snippet: snippet,
    });
    if (out.length >= numResults) break;
  }
  if (out.length === 0) {
    return {
      error:
        "DuckDuckGo returned no parseable results. The HTML format may have changed, or the request was rate-limited. Consider switching to Brave or Tavily in settings.",
    };
  }
  return { results: out };
}

async function searchBrave(query, numResults, apiKey) {
  if (!apiKey) return { error: "Brave Search requires an API key. Add one in factSocial settings." };
  const u = new URL("https://api.search.brave.com/res/v1/web/search");
  u.searchParams.set("q", query);
  u.searchParams.set("count", String(numResults));
  const res = await fetchWithTimeout(
    u.toString(),
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": apiKey,
      },
    },
    SEARCH_TIMEOUT_MS
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return { error: `Brave HTTP ${res.status}${detail ? `: ${truncate(detail, 200)}` : ""}` };
  }
  const data = await res.json();
  const results = (data?.web?.results || []).slice(0, numResults).map((r) => ({
    title: r.title || "",
    url: r.url || "",
    snippet: r.description || "",
  }));
  return { results };
}

async function searchTavily(query, numResults, apiKey) {
  if (!apiKey) return { error: "Tavily requires an API key. Add one in factSocial settings." };
  const res = await fetchWithTimeout(
    "https://api.tavily.com/search",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: numResults,
        include_answer: false,
        search_depth: "basic",
      }),
    },
    SEARCH_TIMEOUT_MS
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return { error: `Tavily HTTP ${res.status}${detail ? `: ${truncate(detail, 200)}` : ""}` };
  }
  const data = await res.json();
  const results = (data?.results || []).slice(0, numResults).map((r) => ({
    title: r.title || "",
    url: r.url || "",
    snippet: r.content || "",
  }));
  return { results };
}

// ────────────────────────────────────────────────────────────────────────────
//  Connection / search self-test for the options page
// ────────────────────────────────────────────────────────────────────────────
async function testConnection() {
  const settings = await getSettings();
  const ep = resolveLlmEndpoint(settings);
  if (ep.error) return { ok: false, error: ep.error };
  // Strip Content-Type from headers for GET; some servers complain.
  const { "Content-Type": _ct, ...getHeaders } = ep.headers;
  try {
    const res = await fetchWithTimeout(
      ep.modelsUrl,
      { method: "GET", headers: getHeaders },
      SEARCH_TIMEOUT_MS
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return {
        ok: false,
        error: `HTTP ${res.status} from ${ep.modelsUrl}${detail ? `: ${truncate(detail, 200)}` : ""}`,
      };
    }
    const data = await res.json();
    const ids = (data?.data || []).map((m) => m.id);
    return { ok: true, models: ids, providerLabel: ep.providerLabel };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

async function testSearch(query) {
  const settings = await getSettings();
  const result = await webSearch(query, 3, settings);
  if (result.error) return { ok: false, error: result.error };
  return { ok: true, results: result.results || [] };
}

// ────────────────────────────────────────────────────────────────────────────
//  Helpers
// ────────────────────────────────────────────────────────────────────────────
// Build a short "current context" block injected into the system prompt at
// request time. Local models in particular have stale training cutoffs and
// need an explicit anchor to interpret words like "today" or "yesterday" in
// posts, and to weight recent search results above old ones.
function buildTemporalContext() {
  const now = new Date();
  // Use Intl for human-readable forms; fall back gracefully if unsupported.
  let longDate;
  try {
    longDate = now.toLocaleDateString(undefined, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch (_) {
    longDate = now.toDateString();
  }
  let timeOfDay;
  try {
    timeOfDay = now.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch (_) {
    timeOfDay = now.toTimeString();
  }
  const isoDate = now.toISOString().slice(0, 10);
  let tz = "UTC";
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch (_) {}
  return [
    "CURRENT CONTEXT (from the fact-checker's clock, not from the post):",
    `- Today's date: ${longDate} (${isoDate}).`,
    `- Local time: ${timeOfDay} (${tz}).`,
    "Use this to:",
    '  • Interpret relative time references in the post ("today", "yesterday", "this week", "earlier", "just now") relative to the date above.',
    "  • Decide whether a claim is current or historical, and bias your web_search queries to retrieve recent results when freshness matters.",
    "  • Recognize that your training data is older than this date; do NOT assume your internal knowledge reflects the present.",
  ].join("\n");
}

function stripThinkBlocks(s) {
  if (!s) return s;
  s = s.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "");
  s = s.replace(/[\s\S]*<think\b[^>]*>/gi, "");
  s = s.replace(/<reasoning\b[^>]*>[\s\S]*?<\/reasoning>/gi, "");
  return s;
}

function parseJsonLoose(content) {
  if (!content) return null;
  try {
    return JSON.parse(content);
  } catch (_) {}
  const fence = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch (_) {}
  }
  const m = content.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch (_) {}
  }
  return null;
}

function clampInt(v, min, max, fallback) {
  const n = parseInt(v, 10);
  if (!isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function truncate(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n) + "…" : s;
}

// ────────────────────────────────────────────────────────────────────────────
//  Chrome MV3 service-worker survival
// ────────────────────────────────────────────────────────────────────────────
// Chrome terminates idle service workers after ~30s. A long fact-check
// (multiple LLM calls + search rounds) can exceed that. The fix:
//   1. Active runtime ports keep the SW alive — and our content script
//      already opens one for the duration of every fact-check.
//   2. As a belt-and-suspenders, register a chrome.alarms tick during
//      every fact-check, since alarms are the only timer Chrome considers
//      a wake-up source after suspension.
// On Firefox MV2 the background page is persistent, so this code is a no-op
// (the IS_SERVICE_WORKER guard ensures the alarm path only runs on Chrome).
//
// We also wire the toolbar action's onClicked event to open the options
// page, so users have a quick path to settings even in browsers where the
// "Manage extension → Preferences" route is buried.

if (IS_SERVICE_WORKER && typeof browser !== "undefined") {
  try {
    if (browser.action && browser.action.onClicked) {
      browser.action.onClicked.addListener(() => {
        try {
          browser.runtime.openOptionsPage();
        } catch (_) {}
      });
    }
    if (browser.alarms && browser.alarms.onAlarm) {
      browser.alarms.onAlarm.addListener(() => {
        // No-op: the listener firing keeps the SW alive while a fact-check
        // is active. The alarm is created in the port handler below.
      });
    }
  } catch (err) {
    console.error("[factSocial] Chrome SW setup failed:", err);
  }
}

// Helper used by the port handler to start/stop a keepalive alarm in Chrome.
// Returns a function the caller invokes when the fact-check is finished.
function startChromeKeepalive() {
  if (!IS_SERVICE_WORKER) return () => {};
  try {
    // periodInMinutes < 0.5 is silently clamped to 0.5 in Chrome unless the
    // extension is in dev/unpacked mode, where smaller values are allowed.
    // 25s = 0.4167 min works on dev installs; in the Web Store build, Chrome
    // bumps it to 30s but our active port is the primary keepalive anyway.
    browser.alarms.create("factsocial-keepalive", {
      delayInMinutes: 0.4,
      periodInMinutes: 0.4,
    });
  } catch (_) {}
  return () => {
    try {
      browser.alarms.clear("factsocial-keepalive");
    } catch (_) {}
  };
}
