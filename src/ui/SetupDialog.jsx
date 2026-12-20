import { useLayoutEffect, useRef } from 'preact/hooks';
import { TableIcon } from './tabletopIcons.jsx';

/** A native modal keeps Tab inside the sheet and restores focus on dismissal. */
export function SetupDialog({ title, onClose, actions, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="home-dialog"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="home-sheet">
        <header>
          <h2>{title}</h2>
          <button
            type="button"
            className="home-close"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            <TableIcon name="clear" />
          </button>
        </header>
        <div className="home-sheet-body">{children}</div>
        {actions}
      </div>
    </dialog>
  );
}
