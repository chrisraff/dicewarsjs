import { useRef } from 'preact/hooks';
import { useEscape } from './hooks/navigation.js';
import { useGameStore } from './hooks/useGameStore.js';
import { TableDialog } from './TableDialog.jsx';

export function QuitConfirm({ store, onOpen, onCancel, onConfirm }) {
  const [open] = useGameStore(store, s => [s.quitConfirmOpen]);
  const cancelRef = useRef(null);

  useEscape(() => {
    if (store.getState().rulesOpen) return;
    if (open) onCancel();
    else onOpen();
  });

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
