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

  function renderResult(targetEl, response, postText) {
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
      '<div class="factsocial-cn-host"></div>' +
      '<footer class="factsocial-footer">via local LLM · factSocial</footer>';
    card.appendChild(makeCloseBtn(card));
    // Only offer the community-note action when we have a usable verdict
    // (skipped on error cards and on the raw/no-JSON fallback above).
    attachCommunityNoteAction(card, postText, r);
    targetEl.appendChild(card);
  }

  // Hang a "Write community note" button under the verdict. Click → spinner
  // → renderCommunityNote populates the host with the note sub-card. The
  // factCheck argument is the parsed verdict object (response.result).
  function attachCommunityNoteAction(card, postText, factCheck) {
    const host = card.querySelector(".factsocial-cn-host");
    if (!host) return;
    if (!postText || typeof postText !== "string" || !postText.trim()) {
      // Without the original post text we can't ask for a note that opens
      // with the right framing — better to hide the button than show one
      // that produces a worse result.
      return;
    }
    renderCommunityNoteIdle(host, postText, factCheck);
  }

  function renderCommunityNoteIdle(host, postText, factCheck) {
    host.innerHTML =
      '<button type="button" class="factsocial-cn-trigger">' +
      '<span class="factsocial-cn-trigger-icon" aria-hidden="true">' +
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M3 4h10M3 8h10M3 12h6"/></svg>' +
      "</span>" +
      '<span class="factsocial-cn-trigger-label">Write community note</span>' +
      "</button>";
    const trigger = host.querySelector(".factsocial-cn-trigger");
    if (trigger) {
      trigger.addEventListener("click", () => fireCommunityNote(host, postText, factCheck));
    }
  }

  async function fireCommunityNote(host, postText, factCheck) {
    renderCommunityNoteLoading(host);
    let response;
    try {
      response = await requestCommunityNote(postText, factCheck);
    } catch (err) {
      response = { ok: false, error: (err && err.message) || String(err) };
    }
    renderCommunityNote(host, postText, factCheck, response);
  }

  function renderCommunityNoteLoading(host) {
    host.innerHTML =
      '<div class="factsocial-cn factsocial-cn-loading">' +
      '<span class="factsocial-spinner" aria-hidden="true"></span>' +
      '<span class="factsocial-cn-loading-label">Drafting a community note…</span>' +
      "</div>";
  }

  function renderCommunityNote(host, postText, factCheck, response) {
    const ok = response && response.ok;
    if (!ok) {
      const err = (response && response.error) || "Unknown error.";
      host.innerHTML =
        '<div class="factsocial-cn factsocial-cn-error">' +
        '<div class="factsocial-cn-error-msg"><strong>Couldn\'t draft a note:</strong> ' +
        escapeHtml(err) +
        "</div>" +
        '<div class="factsocial-cn-actions">' +
        '<button type="button" class="factsocial-cn-retry">Try again</button>' +
        "</div></div>";
      const retry = host.querySelector(".factsocial-cn-retry");
      if (retry) {
        retry.addEventListener("click", () => fireCommunityNote(host, postText, factCheck));
      }
      return;
    }

    const note = String(response.note || "");
    const sourceUrl = String(response.sourceUrl || "");
    const target = Number(response.targetChars) || 400;
    const charCount = note.length;
    const overLimit = charCount > target;
    const safeUrl = isSafeHttpUrl(sourceUrl) ? sourceUrl : "";
    const domain = safeUrl ? extractDomain(safeUrl) : "";

    const sourceHtml = safeUrl
      ? '<a class="factsocial-source-chip factsocial-cn-source" href="' +
        escapeHtml(safeUrl) +
        '" target="_blank" rel="noopener noreferrer" title="' +
        escapeHtml(safeUrl) +
        '">' +
        escapeHtml(domain || safeUrl) +
        "</a>"
      : "";

    host.innerHTML =
      '<div class="factsocial-cn factsocial-cn-ready">' +
      '<div class="factsocial-cn-label">Community note draft</div>' +
      '<div class="factsocial-cn-text"></div>' +
      '<div class="factsocial-cn-meta">' +
      (sourceHtml ? '<div class="factsocial-cn-source-wrap">' + sourceHtml + "</div>" : "") +
      '<span class="factsocial-spacer"></span>' +
      '<span class="factsocial-cn-counter' +
      (overLimit ? " factsocial-cn-counter-over" : "") +
      '" title="Soft target: ' +
      target +
      ' characters">' +
      charCount +
      "/" +
      target +
      "</span>" +
      "</div>" +
      '<div class="factsocial-cn-actions">' +
      '<button type="button" class="factsocial-cn-copy">Copy</button>' +
      '<button type="button" class="factsocial-cn-regen">Regenerate</button>' +
      "</div></div>";

    // Set the note via textContent so URLs/quotes render as plain text
    // (innerHTML would risk interpreting < > if the model emitted any).
    const textEl = host.querySelector(".factsocial-cn-text");
    if (textEl) textEl.textContent = note;

    const copyBtn = host.querySelector(".factsocial-cn-copy");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const payload = safeUrl ? note + " " + safeUrl : note;
        const ok = await copyToClipboard(payload);
        copyBtn.textContent = ok ? "Copied" : "Copy failed";
        copyBtn.classList.toggle("factsocial-cn-copied", ok);
        setTimeout(() => {
          copyBtn.textContent = "Copy";
          copyBtn.classList.remove("factsocial-cn-copied");
        }, 1600);
      });
    }

    const regenBtn = host.querySelector(".factsocial-cn-regen");
    if (regenBtn) {
      regenBtn.addEventListener("click", () => fireCommunityNote(host, postText, factCheck));
    }
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fall through to the legacy path below.
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand && document.execCommand("copy");
      document.body.removeChild(ta);
      return !!ok;
    } catch (_) {
      return false;
    }
  }

  // Send text to background; resolves with the API's structured response.
  async function requestCheck(text, images) {
    try {
      return await browser.runtime.sendMessage({
        type: "factcheck",
        text,
        images: Array.isArray(images) ? images : [],
      });
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  // Send a community-note follow-up; resolves with { ok, note, sourceUrl, ... }.
  // The factCheck argument is the parsed verdict object (response.result from
  // the original fact-check). Single sendMessage round-trip — no streaming.
  async function requestCommunityNote(text, factCheck) {
    try {
      return await browser.runtime.sendMessage({
        type: "community-note",
        text,
        factCheck,
      });
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  // Streaming variant — opens a port and invokes onEvent for every progress /
  // result / error message from the background. Returns a disposer that
  // disconnects the port early if the caller wants to cancel.
  function requestCheckStreaming(text, images, onEvent) {
    // Back-compat: old call sites passed (text, onEvent). If `images` is a
    // function, treat it as the callback.
    if (typeof images === "function") {
      onEvent = images;
      images = [];
    }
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
      port.postMessage({
        type: "factcheck",
        text,
        images: Array.isArray(images) ? images : [],
      });
    } catch (err) {
      safeEvent({ type: "error", error: (err && err.message) || String(err) });
    }
    return () => {
      // Mark as settled before disconnecting so the onDisconnect listener
      // above doesn't fire a synthetic "error" event for what was a
      // deliberate cancel by the caller.
      settled = true;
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
    // Close button doubles as cancel — if the content script attached a
    // dispose function (via card.__factsocialDispose) we call it before
    // removing the card so the in-flight LLM/search calls stop too.
    card.appendChild(makeCloseBtn(card));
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
      const n = Number(event.imagesIncluded) || 0;
      if (n > 0) {
        appendLiveLog(
          card,
          '<span class="factsocial-live-icon">🖼</span><span class="factsocial-live-line">Including ' +
            n +
            " image" +
            (n === 1 ? "" : "s") +
            " from the post</span>"
        );
      }
    } else if (phase === "images_fallback") {
      const n = Number(event.count) || 0;
      const verb =
        event.reason === "lmstudio_required"
          ? "Encoding " + n + " image" + (n === 1 ? "" : "s") + " for the local model"
          : "Re-fetching " + n + " image" + (n === 1 ? "" : "s") + " locally (provider couldn't reach the URL)";
      const item = appendLiveLog(
        card,
        '<span class="factsocial-live-icon">⤓</span><span class="factsocial-live-line">' +
          escapeHtml(verb) +
          ' <span class="factsocial-live-state">…</span></span>'
      );
      if (item) item.dataset.factsocialImagesFallback = "1";
    } else if (phase === "images_fallback_done") {
      const log = card.querySelector(".factsocial-live-log");
      const items = log ? log.querySelectorAll(".factsocial-live-item") : [];
      let target = null;
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it.dataset.factsocialImagesFallback && !it.dataset.factsocialDone) {
          target = it;
          break;
        }
      }
      if (target) {
        target.dataset.factsocialDone = "1";
        const state = target.querySelector(".factsocial-live-state");
        if (state) {
          const enc = Number(event.encoded) || 0;
          const tot = Number(event.total) || 0;
          if (enc === 0) {
            state.textContent = "(all failed)";
            state.classList.add("factsocial-live-error");
          } else if (enc < tot) {
            state.textContent = enc + " of " + tot + " ok";
          } else {
            state.textContent = "ok";
          }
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
    btn.title = "Close (and cancel if still running)";
    btn.textContent = "×";
    btn.addEventListener("click", () => {
      // If the caller attached a disposer, fire it so an in-flight check
      // stops (port disconnects, button re-enables). Result/error cards
      // never set this, so the call is a no-op for them.
      try {
        if (typeof card.__factsocialDispose === "function") {
          card.__factsocialDispose();
        }
      } catch (_) {}
      stopLiveTimer(card);
      card.remove();
    });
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
    requestCommunityNote,
    beginLiveCard,
    handleProgress,
    throttle,
  };
})();
