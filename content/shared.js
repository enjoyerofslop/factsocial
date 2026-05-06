// content/shared.js - factSocial UI primitives shared by Threads and Bluesky
// Exposes window.FactSocial with: makeButton, setBusy, renderResult, requestCheck

(function () {
  "use strict";

  const BUTTON_CLASS = "factsocial-btn";
  const RESULT_CLASS = "factsocial-result";

  function makeButton() {
    const btn = document.createElement("button");
    btn.className = BUTTON_CLASS;
    btn.type = "button";
    btn.title = "Fact-check this post with factSocial (local LLM)";
    btn.setAttribute("aria-label", "Fact-check this post");
    btn.innerHTML =
      '<span class="factsocial-btn-icon" aria-hidden="true">' +
      // tiny inline check-in-circle SVG
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="8" cy="8" r="6.5"/><path d="M5 8.2l2 2 4-4.4"/></svg>' +
      "</span>" +
      '<span class="factsocial-btn-label">Fact-check</span>';
    return btn;
  }

  function setBusy(btn, busy) {
    btn.disabled = !!busy;
    btn.classList.toggle("factsocial-busy", !!busy);
    const lbl = btn.querySelector(".factsocial-btn-label");
    if (lbl) lbl.textContent = busy ? "Checking…" : "Fact-check";
  }

  function renderResult(targetEl, response) {
    // Replace any previous result already attached to this target
    const prev = targetEl.querySelector(":scope > ." + RESULT_CLASS);
    if (prev) {
      stopLiveTimer(prev);
      prev.remove();
    }

    const card = document.createElement("div");
    card.className = RESULT_CLASS;

    if (!response || !response.ok) {
      const err = (response && response.error) || "Unknown error.";
      const hint = providerErrorHint(response && response.providerKey);
      card.innerHTML =
        '<div class="factsocial-error"><strong>factSocial error:</strong> ' +
        escapeHtml(err) +
        '</div><div class="factsocial-hint">' +
        hint +
        "</div>";
      card.appendChild(makeCloseBtn(card));
      targetEl.appendChild(card);
      return;
    }

    const r = response.result;
    if (!r) {
      card.innerHTML =
        '<div class="factsocial-error"><strong>Couldn\'t parse the model\'s response as JSON.</strong> ' +
        "Try a model that follows JSON instructions, or tweak the system prompt in settings.</div>" +
        '<pre class="factsocial-raw">' +
        escapeHtml(response.raw || "") +
        "</pre>";
      card.appendChild(makeCloseBtn(card));
      targetEl.appendChild(card);
      return;
    }

    const verdict = String(r.verdict || "Unverifiable");
    const verdictClass = verdictClassName(verdict);
    const confidence = clampInt(r.confidence, 0, 100);
    const summary = r.summary ? String(r.summary) : "";
    const caveats = r.caveats ? String(r.caveats) : "";

    const claimsArr = Array.isArray(r.claims) ? r.claims : [];
    const claimsHtml = claimsArr.length
      ? '<details class="factsocial-claims" open><summary>Claims (' +
        claimsArr.length +
        ")</summary><ul>" +
        claimsArr
          .map(
            (c) =>
              '<li><span class="factsocial-claim-text">' +
              escapeHtml(c && c.claim ? c.claim : "") +
              '</span><span class="factsocial-claim-assessment">' +
              escapeHtml(c && c.assessment ? c.assessment : "") +
              "</span></li>"
          )
          .join("") +
        "</ul></details>"
      : "";

    const caveatsHtml = caveats
      ? '<div class="factsocial-caveats"><strong>Caveats:</strong> ' +
        escapeHtml(caveats) +
        "</div>"
      : "";

    const sourcesArr = Array.isArray(r.sources)
      ? r.sources.filter((s) => s && s.url)
      : [];
    const sourcesHtml = sourcesArr.length
      ? '<div class="factsocial-sources"><strong>Sources:</strong>' +
        '<div class="factsocial-source-chips">' +
        sourcesArr
          .map((s) => {
            const safeUrl = isSafeHttpUrl(s.url) ? s.url : "";
            const domain = extractDomain(s.url);
            const display = domain || s.title || s.url;
            const tooltip = s.title ? s.title + " — " + (s.url || "") : s.url || "";
            if (!safeUrl) {
              return (
                '<span class="factsocial-source-chip" title="' +
                escapeHtml(tooltip) +
                '">' +
                escapeHtml(display) +
                "</span>"
              );
            }
            return (
              '<a class="factsocial-source-chip" href="' +
              escapeHtml(safeUrl) +
              '" target="_blank" rel="noopener noreferrer" title="' +
              escapeHtml(tooltip) +
              '">' +
              escapeHtml(display) +
              "</a>"
            );
          })
          .join("") +
        "</div></div>"
      : "";

    card.innerHTML =
      '<header class="factsocial-header">' +
      '<span class="factsocial-verdict ' +
      verdictClass +
      '">' +
      escapeHtml(verdict) +
      "</span>" +
      '<span class="factsocial-confidence" title="Model-reported confidence">' +
      confidence +
      "% confidence</span>" +
      '<span class="factsocial-spacer"></span>' +
      "</header>" +
      '<div class="factsocial-summary">' +
      escapeHtml(summary) +
      "</div>" +
      claimsHtml +
      caveatsHtml +
      sourcesHtml +
      '<footer class="factsocial-footer">via local LLM · factSocial</footer>';
    card.appendChild(makeCloseBtn(card));
    targetEl.appendChild(card);
  }

  // Send text to background; resolves with the API's structured response.
  async function requestCheck(text) {
    try {
      return await browser.runtime.sendMessage({ type: "factcheck", text });
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  // Streaming variant — opens a port and invokes onEvent for every progress /
  // result / error message from the background. Returns a disposer that
  // disconnects the port early if the caller wants to cancel.
  function requestCheckStreaming(text, onEvent) {
    let port;
    let settled = false; // result or error already delivered to caller?
    const safeEvent = (e) => {
      if (settled) return;
      if (e && (e.type === "result" || e.type === "error")) settled = true;
      try {
        onEvent(e);
      } catch (_) {}
    };
    try {
      port = browser.runtime.connect({ name: "factcheck" });
    } catch (err) {
      safeEvent({ type: "error", error: (err && err.message) || String(err) });
      return () => {};
    }
    port.onMessage.addListener((msg) => safeEvent(msg));
    port.onDisconnect.addListener(() => {
      // If the port closed and we never received a result, that's a silent
      // failure — make sure the user sees something rather than an
      // indefinite spinner.
      if (settled) return;
      const reason = port.error || browser.runtime.lastError;
      const msg =
        (reason && reason.message) ||
        "The fact-check connection closed before a result was returned. " +
          "The background may have been suspended; try again, or check the " +
          "browser console for details.";
      safeEvent({ type: "error", error: msg });
    });
    try {
      port.postMessage({ type: "factcheck", text });
    } catch (err) {
      safeEvent({ type: "error", error: (err && err.message) || String(err) });
    }
    return () => {
      try {
        port.disconnect();
      } catch (_) {}
    };
  }

  // Live progress card: shown immediately on click, evolves as searches run.
  function beginLiveCard(targetEl) {
    const prev = targetEl.querySelector(":scope > ." + RESULT_CLASS);
    if (prev) {
      stopLiveTimer(prev);
      prev.remove();
    }
    const card = document.createElement("div");
    card.className = RESULT_CLASS + " factsocial-live";
    card.innerHTML =
      '<header class="factsocial-header">' +
      '<span class="factsocial-spinner" aria-hidden="true"></span>' +
      '<span class="factsocial-live-status">Starting fact-check…</span>' +
      '<span class="factsocial-spacer"></span>' +
      '<span class="factsocial-live-elapsed" title="Elapsed time">0s</span>' +
      "</header>" +
      '<div class="factsocial-live-log"></div>';
    targetEl.appendChild(card);
    startLiveTimer(card);
    return card;
  }

  function startLiveTimer(card) {
    const start = Date.now();
    const tick = () => {
      const el = card.querySelector(".factsocial-live-elapsed");
      if (!el) return;
      const sec = Math.round((Date.now() - start) / 1000);
      el.textContent = sec + "s";
      // Once we cross ~25s, hint that long waits are normal for big models.
      if (sec >= 25 && !card.dataset.factsocialHinted) {
        card.dataset.factsocialHinted = "1";
        const status = card.querySelector(".factsocial-live-status");
        if (status && /…$/.test(status.textContent)) {
          status.textContent += " (this can take 30–60s on large models)";
        }
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    card.__factsocialTimer = interval;
  }

  function stopLiveTimer(card) {
    if (card && card.__factsocialTimer) {
      clearInterval(card.__factsocialTimer);
      card.__factsocialTimer = null;
    }
  }

  function setLiveStatus(card, text) {
    if (!card) return;
    const el = card.querySelector(".factsocial-live-status");
    if (el) el.textContent = text;
  }

  function appendLiveLog(card, html) {
    if (!card) return;
    const log = card.querySelector(".factsocial-live-log");
    if (!log) return;
    const item = document.createElement("div");
    item.className = "factsocial-live-item";
    item.innerHTML = html;
    log.appendChild(item);
    return item;
  }

  function handleProgress(card, event) {
    if (!card) return;
    const phase = event && event.phase;
    if (phase === "start") {
      // Persist provider on the card for any future hint text.
      if (event.providerLabel) card.dataset.providerLabel = event.providerLabel;
      if (event.providerKey) card.dataset.providerKey = event.providerKey;
      if (event.model) {
        const status = card.querySelector(".factsocial-live-status");
        if (status) {
          status.title = `${event.providerLabel || "LLM"} · ${event.model}`;
        }
      }
    } else if (phase === "heartbeat") {
      // No status change — just a liveness signal. The elapsed counter is
      // the visible feedback. Bump the spinner title so hover shows we're
      // still alive.
      const spin = card.querySelector(".factsocial-spinner");
      if (spin) {
        const sec = Math.round((event.waitedMs || 0) / 1000);
        spin.title = `Still working (waited ${sec}s)…`;
      }
    } else if (phase === "model_call") {
      setLiveStatus(card, event.message || "Querying the model…");
    } else if (phase === "search_start") {
      setLiveStatus(card, "Searching the web…");
      const item = appendLiveLog(
        card,
        '<span class="factsocial-live-icon">🔎</span><span class="factsocial-live-line"><strong>Search:</strong> ' +
          escapeHtml(event.query || "") +
          ' <span class="factsocial-live-state">…</span></span>'
      );
      if (item) item.dataset.factsocialQuery = event.query || "";
    } else if (phase === "search_done") {
      const log = card.querySelector(".factsocial-live-log");
      const items = log ? log.querySelectorAll(".factsocial-live-item") : [];
      // Match the most recent in-flight search item with the same query.
      let target = null;
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (
          it.dataset.factsocialQuery === (event.query || "") &&
          !it.dataset.factsocialDone
        ) {
          target = it;
          break;
        }
      }
      if (target) {
        target.dataset.factsocialDone = "1";
        const state = target.querySelector(".factsocial-live-state");
        if (state) {
          if (event.error) {
            state.textContent = "(error)";
            state.title = event.error;
            state.classList.add("factsocial-live-error");
          } else {
            const n = Number(event.count) || 0;
            state.textContent = n + " result" + (n === 1 ? "" : "s");
          }
        }
        if (Array.isArray(event.results) && event.results.length) {
          const sub = document.createElement("ul");
          sub.className = "factsocial-live-results";
          for (const r of event.results) {
            const li = document.createElement("li");
            const safe = isSafeHttpUrl(r.url) ? r.url : "";
            li.innerHTML = safe
              ? '<a href="' +
                escapeHtml(safe) +
                '" target="_blank" rel="noopener noreferrer">' +
                escapeHtml(r.title || r.url || "") +
                "</a>"
              : escapeHtml(r.title || r.url || "");
            sub.appendChild(li);
          }
          target.appendChild(sub);
        }
      }
    } else if (phase === "done") {
      setLiveStatus(card, "Finalizing…");
    }
  }

  function makeCloseBtn(card) {
    const btn = document.createElement("button");
    btn.className = "factsocial-close";
    btn.type = "button";
    btn.setAttribute("aria-label", "Close");
    btn.textContent = "×";
    btn.addEventListener("click", () => card.remove());
    return btn;
  }

  function verdictClassName(v) {
    const k = String(v || "")
      .toLowerCase()
      .replace(/[^a-z]/g, "");
    if (k === "true" || k === "mostlytrue") return "factsocial-verdict-true";
    if (k === "mixed") return "factsocial-verdict-mixed";
    if (k === "misleading" || k === "false") return "factsocial-verdict-false";
    if (k === "opinion") return "factsocial-verdict-opinion";
    return "factsocial-verdict-unverifiable";
  }

  function clampInt(n, min, max) {
    const i = Math.round(Number(n) || 0);
    return Math.min(max, Math.max(min, i));
  }

  // Map a provider key to a human-readable error/setup hint. Falls back to a
  // neutral message if the provider key is missing (older code paths).
  function providerErrorHint(providerKey) {
    if (providerKey === "openrouter") {
      return (
        'Using <strong>OpenRouter</strong>: check your API key, the model name, ' +
        "and that your account has credit at " +
        '<a href="https://openrouter.ai/credits" target="_blank" rel="noopener">openrouter.ai/credits</a>. ' +
        "You can change these in factSocial settings."
      );
    }
    if (providerKey === "lmstudio") {
      return (
        'Using <strong>LM Studio</strong>: make sure the local server is started, a model is loaded, ' +
        "and CORS is enabled. The base URL and model are in factSocial settings."
      );
    }
    return "Check your LLM provider settings in the factSocial options page.";
  }

  function isSafeHttpUrl(u) {
    try {
      const parsed = new URL(u);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch (_) {
      return false;
    }
  }

  function extractDomain(u) {
    try {
      const parsed = new URL(u);
      return parsed.hostname.replace(/^www\./, "");
    } catch (_) {
      return "";
    }
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  // Throttle helper for MutationObserver scans.
  function throttle(fn, ms) {
    let timer = null;
    let pending = false;
    return function () {
      if (timer) {
        pending = true;
        return;
      }
      fn();
      timer = setTimeout(() => {
        timer = null;
        if (pending) {
          pending = false;
          fn();
        }
      }, ms);
    };
  }

  window.FactSocial = {
    BUTTON_CLASS,
    RESULT_CLASS,
    makeButton,
    setBusy,
    renderResult,
    requestCheck,
    requestCheckStreaming,
    beginLiveCard,
    handleProgress,
    throttle,
  };
})();
