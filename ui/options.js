// ui/options.js - factSocial settings page

const $ = (id) => document.getElementById(id);
const form = $("settings-form");
const statusEl = $("status");

let DEFAULTS = null;
let CAPS = { ddgAvailable: true, runtime: "background_page" };

async function init() {
  const resp = await browser.runtime.sendMessage({ type: "get-defaults" });
  DEFAULTS = resp.defaults;
  if (resp.caps) CAPS = resp.caps;

  // Chrome service workers can't run DDG. Hide the option and, if the user
  // had it selected from a previous Firefox install (or imported settings),
  // upgrade them to Tavily transparently.
  applyCapsToForm();

  const stored = await browser.storage.local.get(DEFAULTS);
  const merged = { ...DEFAULTS, ...stored };
  if (!CAPS.ddgAvailable && merged.searchProvider === "duckduckgo") {
    merged.searchProvider = "tavily";
  }
  fillForm(merged);
}

function applyCapsToForm() {
  if (!CAPS.ddgAvailable) {
    const sp = $("searchProvider");
    if (sp) {
      const ddg = sp.querySelector('option[value="duckduckgo"]');
      if (ddg) ddg.remove();
    }
  }
}

function fillForm(s) {
  $("llmProvider").value = s.llmProvider || "lmstudio";
  $("lmStudioBaseUrl").value = s.lmStudioBaseUrl || DEFAULTS.lmStudioBaseUrl;
  $("lmStudioModel").value = s.lmStudioModel || DEFAULTS.lmStudioModel;
  $("openRouterApiKey").value = s.openRouterApiKey || "";
  $("openRouterModel").value = s.openRouterModel || DEFAULTS.openRouterModel;

  $("temperature").value = s.temperature;
  $("maxTokens").value = s.maxTokens;
  $("systemPrompt").value = s.systemPrompt;
  $("communityNotePrompt").value = s.communityNotePrompt || DEFAULTS.communityNotePrompt;
  $("webSearchEnabled").checked = !!s.webSearchEnabled;
  $("searchProvider").value = s.searchProvider || "duckduckgo";
  $("searchApiKey").value = s.searchApiKey || "";
  $("searchMaxResults").value = s.searchMaxResults || 5;
  $("imagesEnabled").checked = !!s.imagesEnabled;

  updateApiKeyVisibility();
  updateProviderVisibility();
}

function readForm() {
  return {
    llmProvider: $("llmProvider").value || "lmstudio",
    lmStudioBaseUrl: $("lmStudioBaseUrl").value.trim() || DEFAULTS.lmStudioBaseUrl,
    lmStudioModel: $("lmStudioModel").value.trim() || DEFAULTS.lmStudioModel,
    openRouterApiKey: $("openRouterApiKey").value.trim(),
    openRouterModel: $("openRouterModel").value.trim() || DEFAULTS.openRouterModel,

    temperature: clampFloat($("temperature").value, 0, 2, DEFAULTS.temperature),
    maxTokens: clampInt($("maxTokens").value, 128, 32768, DEFAULTS.maxTokens),
    systemPrompt: $("systemPrompt").value || DEFAULTS.systemPrompt,
    communityNotePrompt: $("communityNotePrompt").value || DEFAULTS.communityNotePrompt,
    webSearchEnabled: $("webSearchEnabled").checked,
    searchProvider: $("searchProvider").value || "duckduckgo",
    searchApiKey: $("searchApiKey").value.trim(),
    searchMaxResults: clampInt($("searchMaxResults").value, 1, 10, DEFAULTS.searchMaxResults),
    imagesEnabled: $("imagesEnabled").checked,
  };
}

function updateApiKeyVisibility() {
  const provider = $("searchProvider").value;
  const field = $("api-key-field");
  if (!field) return;
  field.style.display = provider === "duckduckgo" ? "none" : "";
}

function updateProviderVisibility() {
  const provider = $("llmProvider").value;
  $("lmstudio-fields").hidden = provider !== "lmstudio";
  $("openrouter-fields").hidden = provider !== "openrouter";
}

function clampFloat(raw, min, max, fallback) {
  const n = parseFloat(raw);
  if (!isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(raw, min, max, fallback) {
  const n = parseInt(raw, 10);
  if (!isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function setStatus(msg, kind) {
  statusEl.textContent = msg;
  statusEl.classList.remove("error", "success");
  if (kind) statusEl.classList.add(kind);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const settings = readForm();
  await browser.storage.local.set(settings);
  setStatus("Saved.", "success");
  setTimeout(() => setStatus(""), 1800);
});

$("reset").addEventListener("click", async () => {
  if (!DEFAULTS) return;
  fillForm(DEFAULTS);
  await browser.storage.local.set(DEFAULTS);
  setStatus("Defaults restored.", "success");
  setTimeout(() => setStatus(""), 1800);
});

$("test").addEventListener("click", async () => {
  // Save current values first so the test reflects what's typed in the form.
  const settings = readForm();
  await browser.storage.local.set(settings);
  setStatus("Testing…");
  const resp = await browser.runtime.sendMessage({ type: "test-connection" });
  if (resp && resp.ok) {
    populateModelDatalist(settings.llmProvider, resp.models || []);
    const total = (resp.models || []).length;
    const list = (resp.models || []).slice(0, 5).join(", ");
    const label = resp.providerLabel || "Provider";
    if (total === 0) {
      setStatus(
        `${label} reachable, but no models listed. ${
          settings.llmProvider === "lmstudio" ? "Load a model in LM Studio." : "Check your API key."
        }`,
        "error"
      );
    } else {
      setStatus(
        `${label} OK — ${total} model${total === 1 ? "" : "s"} available. Top: ${list}${
          total > 5 ? "…" : ""
        }`,
        "success"
      );
    }
  } else {
    setStatus(`Connection failed: ${(resp && resp.error) || "unknown error"}`, "error");
  }
});

function populateModelDatalist(provider, modelIds) {
  const dl = document.getElementById(
    provider === "openrouter" ? "openrouter-models" : "lmstudio-models"
  );
  if (!dl) return;
  // For OpenRouter, keep our curated suggestions and append all fetched models;
  // for LM Studio, replace entirely (only loaded models matter).
  if (provider === "lmstudio") dl.innerHTML = "";
  const existing = new Set(Array.from(dl.querySelectorAll("option")).map((o) => o.value));
  for (const id of modelIds) {
    if (existing.has(id)) continue;
    const opt = document.createElement("option");
    opt.value = id;
    dl.appendChild(opt);
  }
}

$("llmProvider").addEventListener("change", updateProviderVisibility);

$("testSearch").addEventListener("click", async () => {
  const settings = readForm();
  await browser.storage.local.set(settings);
  setStatus("Searching…");
  const resp = await browser.runtime.sendMessage({
    type: "test-search",
    query: "current weather san francisco",
  });
  if (resp && resp.ok) {
    const n = (resp.results || []).length;
    if (n === 0) {
      setStatus("Search returned 0 results — try a different provider.", "error");
    } else {
      const first = resp.results[0];
      setStatus(`Got ${n} result${n === 1 ? "" : "s"}. Top: "${(first.title || first.url || "").slice(0, 60)}"`, "success");
    }
  } else {
    setStatus(`Search failed: ${(resp && resp.error) || "unknown error"}`, "error");
  }
});

$("searchProvider").addEventListener("change", updateApiKeyVisibility);

init().catch((err) => {
  setStatus("Failed to load settings: " + (err && err.message), "error");
});
