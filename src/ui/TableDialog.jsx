import { useEffect, useRef } from 'preact/hooks';
import { useGameStore } from './hooks/useGameStore.js';
import './dialogs.css';

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function cycleFocus(event) {
  if (event.key !== 'Tab') return;
  event.preventDefault();
  const items = [...event.currentTarget.querySelectorAll(FOCUSABLE)];
  // Clicking uninteractive copy focuses the card itself. Tab then enters at either end.
  const current = items.indexOf(document.activeElement);
  const next = event.shiftKey ? items[current - 1] || items.at(-1) : items[current + 1] || items[0];
  next?.focus();
}

/** The kind identifies the card and its dw-<kind>-title heading. Escape belongs to each caller. */
export function TableDialog({
  store,
  kind,
  initialFocus,
  describedBy,
  recoverFocus,
  onClose,
  children,
}) {
  const dialogRef = useRef(null);
  const [animate] = useGameStore(store, s => [s.preferences?.reducedMotion !== 'on']);

  useEffect(() => {
    const previous = document.activeElement;
    const dialog = dialogRef.current;
    initialFocus.current?.focus();
    return () => {
      if (previous?.isConnected) {
        previous.focus?.({ preventScroll: true });
      } else if (recoverFocus) {
        // The game can end behind Rules. Find a live control on the replacement screen.
        const scope = document.getElementById('app') || document.body;
        const fallback = [...scope.querySelectorAll('button:not([disabled])')].find(
          button => !dialog?.contains(button)
        );
        fallback?.focus({ preventScroll: true });
      }
    };
  }, [initialFocus, recoverFocus]);

  return (
    <div
      className={`tt-modal tt-modal-${kind}`}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`dw-${kind}-title`}
        aria-describedby={describedBy}
        className={`tt-card dw-${kind}-card${animate ? ' tt-popup-anim' : ''}`}
        tabIndex={-1}
        onKeyDown={cycleFocus}
      >
        {children}
      </div>
    </div>
  );
}
