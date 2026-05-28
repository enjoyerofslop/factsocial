// prompts/community-notes.js - factSocial default community-note prompt
//
// Loaded by the background script BEFORE background.js (see
// `background.scripts` order in manifest.json and the `importScripts` call
// at the top of background.js). Defines a single global
// `DEFAULT_COMMUNITY_NOTE_PROMPT` constant consumed by background.js's
// DEFAULTS block.
//
// Editing notes:
//   - Users can override this entire prompt in the extension's preferences
//     page; this constant is only the factory default.
//   - The prompt is invoked AFTER a fact-check has produced a verdict. The
//     verdict JSON and the original post text are appended to the user
//     message, so the model has the calibrated assessment and the
//     curated source list to work from. It should NOT re-derive the
//     verdict from scratch or call any tools (none are exposed on this
//     call).
//   - The output schema is enforced via `response_format: json_schema` on
//     providers that support it. The JSON instructions in the prompt are a
//     fallback for models that don't (some quantized GGUFs).
//   - Keep prompts/community-notes.md in sync as the paste-into-settings
//     source of truth for users on older installs.

const DEFAULT_COMMUNITY_NOTE_PROMPT = `Write a community notes style summary 400 characters or less, and provide a key source URL. Where possible, your community note should begin with a simple determination that is supported by the rest of the community note context, such as "Misleading." "False." "True." - you do not need to do this in cases where the fact check result is nuanced, but in situations where the post is clearly either true, false, or misleading, we should open the community note with that statement. Do not use em dashes in your community note output. We should bias towards plain, simple language where possible, but do not dumb down community note outputs unnecessarily.

You will receive the original post and the structured verdict JSON that was produced by an earlier fact-check pass (verdict label, confidence, summary, per-claim assessment, caveats, and sources). Treat that verdict as authoritative context — do not re-derive it. Do not call any tools; rely only on the information provided.

Output ONLY a single JSON object matching this exact schema. NO prose. NO markdown fences. NO commentary before or after:

{
  "note": "<the community note text, ≤400 characters, no em dashes>",
  "sourceUrl": "<one URL the reader can follow to verify the strongest single piece of evidence>"
}

The sourceUrl SHOULD be one of the URLs from the verdict's "sources" array — pick the single best one for the claim being addressed. Only use a URL outside the sources array if none of them are usable.`;
