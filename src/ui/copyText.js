/**
 * Copy text to the clipboard, or report why it could not be copied.
 *
 * `writeText` is called SYNCHRONOUSLY, inside the click that calls this. The
 * clipboard is gated on transient user activation, which a
 * `Promise.resolve().then(...)` hop spends before the call is made: the copy
 * would be refused in exactly the browsers that are strictest about it.
 *
 * A missing clipboard (an insecure context, some webviews) and a synchronous
 * throw call `onFailed` before this returns, so the caller can reveal its
 * fallback in the same render as the click. A rejected write calls it later.
 *
 * @module ui/copyText
 * @param {string} text
 * @param {Object} handlers
 * @param {() => void} handlers.onCopied
 * @param {(error: unknown) => void} handlers.onFailed
 */
export function copyText(text, { onCopied, onFailed }) {
  const clipboard = typeof navigator === 'undefined' ? null : navigator.clipboard;
  if (typeof clipboard?.writeText !== 'function') {
    onFailed(new Error('Clipboard API unavailable'));
    return;
  }
  let written;
  try {
    written = clipboard.writeText(text);
  } catch (err) {
    onFailed(err);
    return;
  }
  Promise.resolve(written).then(() => onCopied(), onFailed);
}
