import { useEffect, useRef } from 'preact/hooks';
import { useGameStore } from './hooks/useGameStore.js';
import { TableDialog } from './TableDialog.jsx';

export function QuitConfirm({ store, onOpen, onCancel, onConfirm }) {
  const open = useGameStore(store, s => s.quitConfirmOpen);
  const cancelRef = useRef(null);

  useEffect(() => {
    // Window bubble runs after the board and Settings. Rules claims Escape in capture.
    const handleKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || store.getState().rulesOpen) return;
      if (open) onCancel();
      else onOpen();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [store, open, onOpen, onCancel]);

  if (!open) return null;

  return (
    <TableDialog
      store={store}
      kind="quit"
      initialFocus={cancelRef}
      onClose={onCancel}
      describedBy="dw-quit-message"
    >
      <h2 id="dw-quit-title">Abandon this game?</h2>
      <p id="dw-quit-message">The board is discarded and you go back to the setup screen.</p>
      <div className="dw-quit-actions">
        <button type="button" className="tt-button tt-gold" onClick={onCancel} ref={cancelRef}>
          Keep playing
        </button>
        <button type="button" className="tt-button" onClick={onConfirm}>
          Quit
        </button>
      </div>
    </TableDialog>
  );
}
