import { useEffect, useRef, useState } from 'preact/hooks';

/**
 * The worker receives a compact request and posts a count after each game,
 * then either the final standings with the last replay or an error message.
 * Match histories stay in the worker.
 */
export function useCompetition() {
  const active = useRef(null);
  const [run, setRun] = useState({});

  function stop() {
    active.current?.terminate();
    active.current = null;
  }

  // Switching tabs must stop a long simulation, even partway through a match.
  useEffect(() => stop, []);

  function reset() {
    stop();
    setRun({});
  }

  function start(request) {
    if (active.current) return;
    setRun({ progress: 0 });
    try {
      const worker = new Worker(new URL('../../arena/competitionWorker.js', import.meta.url), {
        type: 'module',
      });
      active.current = worker;
      worker.onmessage = ({ data }) => {
        if (worker !== active.current) return;
        if (data.result || data.error) stop();
        setRun(data);
      };
      worker.onerror = () => {
        if (worker !== active.current) return;
        stop();
        setRun({ error: 'Couldn’t start the simulation. Reload the page and try again.' });
      };
      worker.postMessage({ ...request, baseSeed: Date.now() });
    } catch (err) {
      stop();
      setRun({ error: err.message || 'Couldn’t start the simulation.' });
    }
  }

  return { ...run, start, reset };
}
