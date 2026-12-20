import { useRef } from 'preact/hooks';
import { playerName } from '../store/GameStore.js';
import { SeatBadge, seatColor, TableIcon } from './tabletopIcons.jsx';
import { diceCount } from './spokenName.js';

// Standard games often seat several copies of the same bot.
export function seatLabel(names, id) {
  const name = playerName(names, id);
  const label = name.replace(/ AI$/, '');
  return names.indexOf(name) === names.lastIndexOf(name) ? label : `${label} ${id + 1}`;
}

function PlayerRow({ player, name, current, target, colorBlind, details = false }) {
  const { id, territoryCount, stock, largestGroup, eliminated } = player;
  const cell = details ? 'cell' : undefined;
  return (
    <span
      className="tt-player"
      role={details ? 'row' : undefined}
      aria-current={current ? 'true' : undefined}
      data-target={target || undefined}
      data-out={eliminated || undefined}
      style={{ '--seat': seatColor(id, colorBlind) }}
    >
      <span className="tt-name" role={details ? 'rowheader' : undefined}>
        <SeatBadge id={id} colorBlind={colorBlind} />
        <span title={name}>{name}</span>
      </span>
      {eliminated ? (
        <span className="tt-out" role={cell} aria-colspan="3">
          Out
        </span>
      ) : (
        <>
          <b role={cell}>{territoryCount}</b>
          {details && <b role={cell}>{largestGroup}</b>}
          <b className="tt-stock" role={cell}>
            {stock}
          </b>
        </>
      )}
    </span>
  );
}

function TurnOrder({ game, names, current, target, colorBlind }) {
  const dialog = useRef(null);
  const order = game.turnOrder.filter(id => game.players[id]);
  const live = order.filter(id => !game.players[id].eliminated);
  function row(id, details) {
    return (
      <PlayerRow
        key={id}
        player={game.players[id]}
        name={seatLabel(names, id)}
        current={id === current}
        target={id === target}
        colorBlind={colorBlind}
        details={details}
      />
    );
  }
  return (
    <>
      <button
        type="button"
        className="tt-roster"
        data-many={live.length > 5 || undefined}
        aria-label="All player stats"
        aria-haspopup="dialog"
        title="All player stats"
        onClick={() => dialog.current.showModal()}
      >
        <span className="tt-player tt-label" aria-hidden="true">
          <span>Turn order</span>
          <span>Land</span>
          <span>Stock</span>
        </span>
        {live.map(id => row(id, false))}
      </button>
      {/* The browser traps focus and restores it to the roster on close. Keep the
        board's document shortcuts and quit handler out of this native dialog. */}
      <dialog
        ref={dialog}
        className="tt-stats"
        aria-label="Player stats"
        onKeyDown={event => event.stopPropagation()}
        onClick={event => {
          if (event.target === dialog.current) dialog.current.close();
        }}
      >
        <div>
          <header>
            <h2>Turn order</h2>
            <button
              type="button"
              className="tt-round-button"
              aria-label="Close player stats"
              onClick={() => dialog.current.close()}
            >
              <TableIcon name="clear" />
            </button>
          </header>
          <div role="table" aria-label="Players in turn order">
            <div className="tt-player tt-label" role="row">
              <span role="columnheader">Player</span>
              <span role="columnheader">Land</span>
              <span role="columnheader">Group</span>
              <span role="columnheader">Stock</span>
            </div>
            {order.map(id => row(id, true))}
          </div>
          <p>
            Each land in your largest connected group earns one die at turn end. Extra dice wait in
            stock.
          </p>
        </div>
      </dialog>
    </>
  );
}

/** At phone widths the same turn tracker becomes a compact row above the map. */
export function SupplyStatus({
  game,
  names,
  current,
  human,
  colorBlind,
  difficulty,
  target,
  group,
  onToggle,
}) {
  const own = current === human;
  const supply =
    game.players[human] && !game.players[human].eliminated ? game.players[human] : null;
  const count = (supply ?? game.players[current])?.largestGroup ?? 0;
  const turn = own ? 'Your turn' : `${seatLabel(names, current)}’s turn`;
  return (
    <aside className="tt-sidebar" aria-label="Turn and supply" data-human={own || undefined}>
      <div className="tt-turn">
        <SeatBadge id={current} colorBlind={colorBlind} />
        <div>
          <span className="tt-label">
            {difficulty} · {game.players.length} players
          </span>
          <h2 title={turn}>{turn}</h2>
        </div>
      </div>
      <button
        className="tt-group"
        type="button"
        disabled={!onToggle}
        onClick={onToggle}
        aria-pressed={Boolean(group)}
        aria-label={`${supply ? 'Your' : 'Current player’s'} largest connected group, ${count} ${count === 1 ? 'territory' : 'territories'}, ${diceCount(count)} at turn end`}
        title={group ? 'Return to the board' : 'Largest connected group'}
      >
        <TableIcon name="link" />
        <span>
          <span className="tt-label">
            {!own && supply ? 'Your largest group' : 'Largest group'}
          </span>
          <strong>{count} connected</strong>
        </span>
        {onToggle && <TableIcon name="eye" />}
      </button>
      <TurnOrder
        game={game}
        names={names}
        current={current}
        target={target}
        colorBlind={colorBlind}
      />
    </aside>
  );
}
