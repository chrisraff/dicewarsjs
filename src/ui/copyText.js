import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

// Write during the click so the browser still sees user activation. Missing
// clipboard or a synchronous throw reveals the fallback in that same render.
export async function copyText(text, { onCopied, onFailed }) {
  const clipboard = globalThis.navigator?.clipboard;
  if (typeof clipboard?.writeText !== 'function') {
    onFailed(new Error('Clipboard API unavailable'));
    return;
  }
  try {
    await clipboard.writeText(text);
  } catch (err) {
    onFailed(err);
    return;
  }
  onCopied();
}

// Select only after the input or textarea is mounted, including when a
// clipboard or share-sheet promise rejects. Retry selects the text again.
export function useCopyField(source) {
  const ref = useRef(null);
  const [field, setField] = useState(null);
  // Reset before the new button can receive its first click.
  useLayoutEffect(() => setField(null), [source]);
  useEffect(() => {
    if (!field) return;
    ref.current?.focus();
    ref.current?.select();
  }, [field]);
  return [field, value => setField({ ref, value, readOnly: true })];
}
