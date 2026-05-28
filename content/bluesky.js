// content/bluesky.js - factSocial Bluesky integration
// Bluesky uses stable data-testid attributes which makes detection straightforward.

(function () {
  "use strict";

  const FS = window.FactSocial;
  if (!FS) return;

  const POST_SELECTOR = [
    '[data-testid^="feedItem-by-"]',
    '[data-testid^="postThreadItem-by-"]',
  ].join(",");

  function findActionRow(post) {
    // Bluesky's action buttons share known testids.
    const reply =
      post.querySelector('[data-testid="replyBtn"]') ||
      post.querySelector('[aria-label="Reply" i]');
    const like =
      post.querySelector('[data-testid="likeBtn"]') ||
      post.querySelector('[aria-label*="Like" i]');
    const anchor = reply || like;
    if (!anchor) return null;

    // Walk up until we hit a container with multiple action buttons.
    let node = anchor.parentElement;
    for (let i = 0; i < 8 && node && node !== post; i++) {
      const buttons = node.querySelectorAll(
        '[data-testid="replyBtn"], [data-testid="repostBtn"], [data-testid="likeBtn"]'
      );
      if (buttons.length >= 2) return node;
      node = node.parentElement;
    }
    return anchor.parentElement || null;
  }

  // Bluesky serves post images from cdn.bsky.app. The path encodes the role:
  //   /img/feed_thumbnail/...  — small preview
  //   /img/feed_fullsize/...   — full post image
  //   /img/avatar/...          — profile photo (skip)
  // We promote thumbnails to fullsize when possible to give the model better
  // detail on text/numbers in screenshots.
  function extractImages(post) {
    const out = [];
    const seen = new Set();
    const imgs = post.querySelectorAll("img");
    for (const img of imgs) {
      const raw = img.currentSrc || img.src || "";
      if (!raw || !/^https?:/i.test(raw)) continue;
      let parsed;
      try {
        parsed = new URL(raw);
      } catch (_) {
        continue;
      }
      if (parsed.hostname !== "cdn.bsky.app") continue;
      if (parsed.pathname.includes("/img/avatar/")) continue;
      if (parsed.pathname.includes("/img/banner/")) continue;
      if (img.closest('[data-testid="userAvatarImage"]')) continue;

      // Skip tiny images that slip past the path filter (link cards' favicons).
      const w = img.naturalWidth || img.getBoundingClientRect().width || 0;
      if (w && w < 80) continue;

      const promoted = raw.replace("/img/feed_thumbnail/", "/img/feed_fullsize/");
      if (seen.has(promoted)) continue;
      seen.add(promoted);
      out.push(promoted);
      if (out.length >= 4) break;
    }
    return out;
  }

  function extractText(post) {
    const direct = post.querySelector('[data-testid="postText"]');
    if (direct) return (direct.innerText || "").trim();

    // Fallback: longest contentful div[dir="auto"] inside this post that isn't a handle.
    const candidates = Array.from(post.querySelectorAll('div[dir="auto"]'));
    let best = "";
    for (const el of candidates) {
      const t = (el.innerText || "").trim();
      if (t.length > best.length && !/^@/.test(t)) best = t;
    }
    return best || (post.innerText || "").trim();
  }

  function attach(post) {
    if (post.dataset.factsocialAttached) return;
    const row = findActionRow(post);
    if (!row) return;

    post.dataset.factsocialAttached = "1";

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
    wrap.appendChild(btn);
    row.appendChild(wrap);
  }

  function scan() {
    document.querySelectorAll(POST_SELECTOR).forEach(attach);
  }

  const scanThrottled = FS.throttle(scan, 400);
  const obs = new MutationObserver(scanThrottled);
  obs.observe(document.body, { childList: true, subtree: true });

  scan();
  setTimeout(scan, 1000);
  setTimeout(scan, 3000);
})();
