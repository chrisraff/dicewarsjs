import { useAnnouncer } from './hooks/useAnnouncer.js';

// Keep this initially empty region mounted across screen changes.
export function ScreenReaderAnnouncer({ store }) {
  const announcement = useAnnouncer(store);
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" role="status">
      {announcement}
    </div>
  );
}
