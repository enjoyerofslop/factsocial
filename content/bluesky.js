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
      FS.setBusy(btn, true);
      const card = FS.beginLiveCard(post);
      let finalized = false;
      const finalize = (resp) => {
        if (finalized) return;
        finalized = true;
        FS.renderResult(post, resp);
        FS.setBusy(btn, false);
      };
      FS.requestCheckStreaming(text, (event) => {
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
