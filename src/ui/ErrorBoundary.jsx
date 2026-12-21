import { Component } from 'preact';

// Preact caches rejected lazy imports. Only a reload fetches the new chunk.
// Some loaders wrap the failure in a cause, which may itself be cyclic.
const CHUNK_ERROR =
  /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i;

function needsReload(error) {
  for (let depth = 0; error && depth < 4; depth++) {
    if (
      error.name === 'ChunkLoadError' ||
      CHUNK_ERROR.test(typeof error === 'string' ? error : error.message)
    )
      return true;
    error = error.cause;
  }
  return false;
}

export class ErrorBoundary extends Component {
  state = { recovery: null };

  static getDerivedStateFromError(error) {
    return { recovery: needsReload(error) ? 'reload' : 'retry' };
  }

  componentDidCatch(err) {
    console.error('[UI] Render error:', err);
  }

  render() {
    const { recovery } = this.state;
    if (!recovery) return this.props.children;
    const reload = recovery === 'reload';
    return (
      <div className="tt-message" role="alert">
        <div className="tt-card">
          <p>{reload ? "Couldn't load this screen." : 'Something went wrong.'}</p>
          {reload && <p>Reload to get the latest version of Dice Wars.</p>}
          <button
            type="button"
            className="tt-button tt-gold"
            onClick={() => (reload ? window.location.reload() : this.setState({ recovery: null }))}
          >
            {reload ? 'Reload' : 'Try again'}
          </button>
        </div>
      </div>
    );
  }
}
