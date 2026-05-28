// content/threads.js - factSocial Threads integration
// Threads' DOM is dynamic, obfuscated, and changes often, so detection uses
// multiple fallback strategies. If the script can't find a good action row,
// it appends the button at the end of the post container as a last resort.

(function () {
  "use strict";

  const FS = window.FactSocial;
  if (!FS) {
    console.warn("[factSocial] FactSocial helpers missing on Threads page");
    return;
  }

  // Selectors that probe for any of the canonical action buttons on a post.
  const ACTION_PROBES = [
    '[aria-label="Like" i]',
    '[aria-label="Unlike" i]',
    '[aria-label="Reply" i]',
    '[aria-label="Repost" i]',
    '[aria-label="Share" i]',
    '[aria-label*="like" i]',
    '[aria-label*="reply" i]',
    '[aria-label*="repost" i]',
    '[aria-label*="comment" i]',
    'svg[aria-label*="Like" i]',
    'svg[aria-label*="Reply" i]',
  ].join(",");

  // Find the row that contains the post's action buttons (Like / Reply /
  // Repost / Share). Walk up from any probe match until we hit a container
  // that holds at least two of them.
  function findActionRow(post) {
    const probe = post.querySelector(ACTION_PROBES);
    if (!probe) return null;

    let node = probe;
    for (let i = 0; i < 10 && node && node !== post; i++) {
      const matches = node.querySelectorAll(ACTION_PROBES);
      if (matches.length >= 2) return node;
      node = node.parentElement;
    }
    return probe.parentElement || null;
  }

  // Threads serves post images from Instagram's CDN. Avatars come from the
  // same hosts but are wrapped in profile-link anchors and rendered small,
  // so we filter on both signals.
  const IMAGE_HOST_RE = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

  // Pick the highest-resolution candidate from an <img>'s srcset, falling
  // back to its src. Threads uses srcset to ship a 320 / 640 / 1080 ladder;
  // taking the largest gives the model the cleanest signal.
  function bestSrc(img) {
    const set = img.getAttribute("srcset") || "";
    if (set) {
      const candidates = set
        .split(",")
        .map((entry) => {
          const parts = entry.trim().split(/\s+/);
          const u = parts[0];
          const w = parseInt(parts[1] || "0", 10) || 0;
          return { u, w };
        })
        .filter((c) => c.u);
      candidates.sort((a, b) => b.w - a.w);
      if (candidates[0]) return candidates[0].u;
    }
    return img.currentSrc || img.src || "";
  }

  // Find post-body images attached to this post element.
  function extractImages(post) {
    const out = [];
    const seen = new Set();
    const imgs = post.querySelectorAll("img");
    for (const img of imgs) {
      const src = bestSrc(img);
      if (!src || !/^https?:/i.test(src)) continue;

      let host = "";
      try {
        host = new URL(src).hostname;
      } catch (_) {
        continue;
      }
      if (!IMAGE_HOST_RE.test(host)) continue;

      // Skip avatars — Threads wraps profile photos in /@user links.
      if (img.closest('a[href*="/@"]')) continue;

      // Skip tiny images (avatars, reaction bubbles). naturalWidth is 0 if
      // the image hasn't finished loading; fall back to rendered size.
      const w = img.naturalWidth || img.getBoundingClientRect().width || 0;
      if (w && w < 80) continue;

      if (seen.has(src)) continue;
      seen.add(src);
      out.push(src);
      if (out.length >= 4) break;
    }
    return out;
  }

  // Pull the most likely body-text out of a post element.
  function extractText(post) {
    // Strategy 1: Threads exposes spans with class containing 'x1lliihq' or
    //             nested div[dir="auto"] for body text. The longest text
    //             block that isn't a username/timestamp is almost always
    //             the post body.
    const candidates = Array.from(post.querySelectorAll('div[dir="auto"], span[dir="auto"]'));
    const filtered = candidates
      .map((el) => ({ el, text: (el.innerText || "").trim() }))
      .filter(({ el, text }) => {
        if (!text || text.length < 3) return false;
        if (/^@\w/.test(text) && text.length < 40) return false; // username
        if (/^\d+\s*(s|m|h|d|w|y)$/i.test(text)) return false; // timestamp
        if (/^\d+(\.\d+)?[KkMm]?$/.test(text)) return false; // counts
        if (el.closest("time")) return false;
        if (/^(translate|reply|repost|share|like|follow|view\s)/i.test(text)) return false;
        return true;
      });

    if (filtered.length) {
      filtered.sort((a, b) => b.text.length - a.text.length);
      return filtered[0].text;
    }
    // Fallback: full element text (last resort).
    return (post.innerText || "").trim();
  }

  // ── Post detection — multiple strategies, deduplicated. ──────────────────
  function collectPosts() {
    const posts = new Set();

    // Strategy 1: classic <article> elements (still used in many feeds).
    document.querySelectorAll("article").forEach((el) => posts.add(el));

    // Strategy 2: Threads marks each post container as a pressable.
    document
      .querySelectorAll('[data-pressable-container="true"]')
      .forEach((el) => posts.add(el));

    // Strategy 3: links to /@user/post/<id> always belong to a post.
    //             Walk up to the nearest container that holds an action row.
    document.querySelectorAll('a[href*="/post/"]').forEach((a) => {
      let node = a.parentElement;
      for (let i = 0; i < 12 && node; i++) {
        if (node.querySelector(ACTION_PROBES)) {
          posts.add(node);
          return;
        }
        node = node.parentElement;
      }
    });

    return Array.from(posts).filter(isLikelyPost);
  }

  function isLikelyPost(el) {
    // Must contain at least one action button — otherwise it's a header,
    // sidebar widget, or composer.
    if (!el.querySelector(ACTION_PROBES)) return false;
    // Skip nested matches: if a parent is already a post, prefer the parent
    // (handled by the Set dedup + parent walk in collectPosts).
    return true;
  }

  function attach(post) {
    if (post.dataset.factsocialAttached) return;

    let row = findActionRow(post);
    let usedFallback = false;
    if (!row) {
      // Last-resort fallback: append the button to the post itself.
      row = post;
      usedFallback = true;
    }

    // Dedup at the row level. Threads' DOM layers <article>,
    // [data-pressable-container], and /post/ link wrappers around the same
    // logical post, so multiple `attach()` calls can resolve to the same row.
    // The first call claims the row; subsequent calls bail.
    if (row.dataset.factsocialRow === "1") {
      post.dataset.factsocialAttached = "1";
      return;
    }
    // Also bail if the row sits inside a wrapper that's already claimed
    // (broader detection found the row first).
    for (let n = row.parentElement; n && n !== document.body; n = n.parentElement) {
      if (n.dataset && n.dataset.factsocialRow === "1") {
        post.dataset.factsocialAttached = "1";
        return;
      }
    }
    // Or if a narrower row was claimed inside this one already.
    if (row.querySelector('[data-factsocial-row="1"]')) {
      post.dataset.factsocialAttached = "1";
      return;
    }

    post.dataset.factsocialAttached = "1";
    row.dataset.factsocialRow = "1";

    const btn = FS.makeButton();
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = extractText(post);
      if (!text || text.length < 3) {
        FS.renderResult(post, {
          ok: false,
          error: "Couldn't read this post's text from the page.",
        });
        return;
      }
      const images = extractImages(post);
      FS.setBusy(btn, true);
      const card = FS.beginLiveCard(post);
      let finalized = false;
      const finalize = (resp) => {
        if (finalized) return;
        finalized = true;
        FS.renderResult(post, resp, text);
        FS.setBusy(btn, false);
      };
      const dispose = FS.requestCheckStreaming(text, images, (event) => {
        if (event.type === "progress") {
          FS.handleProgress(card, event);
        } else if (event.type === "result") {
          finalize(event.response);
        } else if (event.type === "error") {
          finalize({
            ok: false,
            error: event.error,
            providerKey: card.dataset.providerKey,
            providerLabel: card.dataset.providerLabel,
          });
        }
      });
      // Wire the live card's close × to cancel the in-flight check rather
      // than leaving the background to keep burning tokens after dismiss.
      card.__factsocialDispose = () => {
        try { dispose(); } catch (_) {}
        finalized = true;
        FS.setBusy(btn, false);
      };
    });

    const wrap = document.createElement("div");
    wrap.className = "factsocial-btn-wrap";
    if (usedFallback) wrap.classList.add("factsocial-btn-wrap-fallback");
    wrap.appendChild(btn);
    row.appendChild(wrap);
  }

  function scan() {
    collectPosts().forEach(attach);
  }

  const scanThrottled = FS.throttle(scan, 400);
  const obs = new MutationObserver(scanThrottled);
  obs.observe(document.body, { childList: true, subtree: true });

  // Initial pass + retries while the SPA hydrates.
  scan();
  setTimeout(scan, 800);
  setTimeout(scan, 2500);
  setTimeout(scan, 6000);
})();
