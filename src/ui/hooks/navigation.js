import { useEffect, useRef } from 'preact/hooks';

// Route changes unmount the old trigger. Leave later focus changes to the player.
export function useMountFocus() {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

// Window bubble runs after the board and Settings. Rules claims Escape in capture.
export function useEscape(action, capture = false) {
  useEffect(() => {
    if (!action) return;
    function handleKey(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (capture) event.preventDefault();
      action();
    }
    window.addEventListener('keydown', handleKey, capture);
    return () => window.removeEventListener('keydown', handleKey, capture);
  }, [action, capture]);
}
