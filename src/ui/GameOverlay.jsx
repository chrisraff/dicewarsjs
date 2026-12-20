import { areaElementId } from '../controller/KeyboardController.js';
import { formatWinChance } from '../game/attackPreview.js';
import { useGameStore } from './hooks/useGameStore.js';
import { diceCount } from './spokenName.js';
import { seatLabel } from './SupplyStatus.jsx';
import { StackIcon } from './StackIcon.jsx';
import { TableIcon, seatColor } from './tabletopIcons.jsx';

function Fighter({ owner, count, name, colorBlind, mode }) {
  return (
    <span className="tt-fighter" style={{ '--seat': seatColor(owner, colorBlind) }}>
      <StackIcon owner={owner} count={count} colorBlind={colorBlind} mode={mode} />
      <b title={name}>{name}</b>
    </span>
  );
}

function Forecast({ preview, names, prefs }) {
  const colorBlind = prefs.colorBlindMode;
  // Keep exact counts on both sides even when the board shows stacks.
  const mode = ['face-on', 'number'].includes(prefs.diceDisplayMode)
    ? prefs.diceDisplayMode
    : 'angled';
  const {
    attacker,
    defender,
    attackerDice,
    defenderDice,
    probability,
    currentReinforcements,
    projectedReinforcements,
  } = preview;
  const name = seatLabel(names, defender);
  const chance = formatWinChance(probability);
  return (
    <div className="tt-forecast" role="group" aria-label="Attack preview">
      <span id="dw-forecast" className="sr-only">
        Your {diceCount(attackerDice)} against {name} with {diceCount(defenderDice)}. Win chance{' '}
        {chance}. Reinforcements at turn end change from {currentReinforcements} to{' '}
        {projectedReinforcements} on a win.
      </span>
      <div className="tt-fighters" aria-hidden="true">
        <Fighter
          owner={attacker}
          count={attackerDice}
          name="You"
          colorBlind={colorBlind}
          mode={mode}
        />
        <TableIcon name="swords" />
        <Fighter
          owner={defender}
          count={defenderDice}
          name={name}
          colorBlind={colorBlind}
          mode={mode}
        />
      </div>
      <div className="tt-chance" aria-hidden="true">
        <span className="tt-label">Win chance</span>
        <strong>{chance}</strong>
        <span className="tt-meter" style={{ background: seatColor(defender, colorBlind) }}>
          <i
            style={{ width: `${100 * probability}%`, background: seatColor(attacker, colorBlind) }}
          />
        </span>
      </div>
      <div className="tt-impact" aria-hidden="true">
        <span className="tt-label">Dice at turn end</span>
        <div>
          <strong>{currentReinforcements}</strong>
          <TableIcon name="next" />
          <strong>{projectedReinforcements}</strong>
          <small>on win</small>
        </div>
      </div>
    </div>
  );
}

function Status({ icon, heading, children }) {
  return (
    <div className="tt-status">
      <TableIcon name={icon} />
      <div>
        <strong>{heading}</strong>
        <p>{children}</p>
      </div>
    </div>
  );
}

function TurnPrompt({
  game,
  turn,
  awaiting,
  group,
  noAttacks,
  rolling,
  spectator,
  rollOnReselect,
  reinforcing,
}) {
  if (group) {
    const n = group.ids.length;
    return (
      <Status icon="link" heading={n === 1 ? '1 connected land' : `${n} connected lands`}>
        Each earns one die at turn end.
      </Status>
    );
  }
  if (rolling)
    return (
      <Status icon="roll" heading="Rolling dice…">
        Ties go to the defender.
      </Status>
    );
  if (game.winner != null)
    return (
      <Status icon="crown" heading={turn ? `${turn} wins!` : 'You win!'}>
        All territories conquered.
      </Status>
    );
  /*
   * End-of-turn reinforcements (#252). The store has already moved the turn on,
   * so `turn` names the NEXT seat here. `reinforcing` names the seat that just
   * ended, and it stays set until the next turn opens.
   */
  if (reinforcing)
    return reinforcing.own ? (
      <Status icon="link" heading="Reinforcing…">
        Placing dice on your territories.
      </Status>
    ) : (
      <Status icon="link" heading={`${reinforcing.name} is reinforcing…`}>
        Placing dice on their territories.
      </Status>
    );
  if (turn)
    return (
      <Status icon="target" heading={`${turn} is thinking…`}>
        {spectator ? 'Watching the game' : 'Waiting for your turn'}
      </Status>
    );
  // The player's seat with input not yet open. The reinforcement before it is
  // covered above, so this is only the moment before the turn starts.
  if (!awaiting)
    return (
      <Status icon="target" heading="Your turn">
        Getting the board ready…
      </Status>
    );
  if (awaiting === 'selectTo')
    return (
      <Status icon="target" heading="Choose a target">
        {rollOnReselect
          ? 'Select an adjacent enemy to preview, then again to roll.'
          : 'Select an adjacent enemy to preview the attack.'}
      </Status>
    );

  const last = game.history?.at(-1);
  if (last?.type === 'ATTACK' && last.result) {
    const { success, attackerRoll, defenderRoll } = last.result;
    return (
      <Status
        icon="swords"
        heading={`${success ? 'Captured' : 'Defender held'} · ${attackerRoll.total} to ${defenderRoll.total}`}
      >
        {noAttacks
          ? 'No attacks available. End your turn to reinforce.'
          : 'Choose another stack or end your turn.'}
      </Status>
    );
  }
  if (noAttacks)
    return (
      <Status icon="end" heading="No attacks available">
        End your turn to reinforce.
      </Status>
    );
  return (
    <Status icon="target" heading="Choose your stack">
      Pick one of your territories with at least two dice.
    </Status>
  );
}

// Keyboard activation removes the pressed control. Return to a real territory
// before it disappears, so the player can keep moving with the arrow keys.
function returnToBoard(event, id) {
  if (event.detail === 0 && id != null) {
    document.getElementById(areaElementId(id))?.focus({ preventScroll: true });
  }
}

export function GameOverlay({
  store,
  controller,
  game,
  names,
  current,
  human,
  prefs,
  awaiting,
  pendingAttack,
  group,
  reinforcingSeat = null,
  rollRef,
}) {
  const noAttacks = useGameStore(store, s => s.noValidMoves);
  const rolling = useGameStore(store, s => s.animationPhase === 'battle');
  const source = useGameStore(store, s => s.selectedFrom);
  const preview = group ? null : pendingAttack;
  const own = current === human;
  const turn = own ? null : seatLabel(names, current);
  const reinforcing =
    reinforcingSeat == null
      ? null
      : reinforcingSeat === human
        ? { own: true }
        : { own: false, name: seatLabel(names, reinforcingSeat) };
  const inspecting = group || (own && awaiting === 'selectTo');
  const showKey = preview && prefs.showConnections !== 'off';
  const returnArea = group ? (pendingAttack?.to ?? source ?? group.ids[0]) : source;
  const clear = inspecting && (
    <button
      type="button"
      className="tt-clear"
      data-return-area={returnArea}
      onClick={event => {
        returnToBoard(event, returnArea);
        controller.cancelSelection();
      }}
      title={group ? 'Hide largest group (Esc)' : 'Clear selection (Esc)'}
    >
      <TableIcon name="clear" />
      Clear
    </button>
  );

  return (
    <>
      <div className="tt-dock" data-rolling={rolling || undefined} data-acting={own || undefined}>
        {preview ? (
          <>
            <Forecast preview={preview} names={names} prefs={prefs} />
            <button
              type="button"
              aria-describedby="dw-forecast"
              data-return-area={source}
              className="tt-action tt-gold"
              onClick={event => {
                returnToBoard(event, preview.to);
                controller.confirmAttack();
              }}
            >
              <TableIcon name="roll" />
              Roll dice
            </button>
          </>
        ) : (
          <>
            <TurnPrompt
              game={game}
              turn={turn}
              awaiting={awaiting}
              group={group}
              noAttacks={noAttacks}
              rolling={rolling}
              spectator={human === null}
              rollOnReselect={prefs.rollOnReselect !== 'off'}
              reinforcing={reinforcing}
            />
            {rolling && <div className="tt-roll-zone" ref={rollRef} aria-hidden="true" />}
            {/* Keep Clear above the dock while inspecting a pending attack.
                Otherwise a second tap on Clear would land on Roll dice. */}
            {!pendingAttack && clear}
            {own && (!inspecting || pendingAttack) && awaiting && (
              <span className="tt-income">
                <TableIcon name="roll" />
                {diceCount(game.players[current].largestGroup)} at turn end
              </span>
            )}
          </>
        )}
        {own && (
          <button
            type="button"
            className={`tt-action dw-end-turn${preview ? '' : ' tt-gold'}`}
            aria-disabled={awaiting ? undefined : 'true'}
            aria-keyshortcuts={awaiting ? 'E' : undefined}
            title={awaiting ? 'End turn (E)' : undefined}
            onClick={awaiting ? () => controller.endHumanTurn() : undefined}
          >
            End turn
            <TableIcon name="end" />
          </button>
        )}
      </div>
      {pendingAttack && (
        <div className="tt-guide">
          {showKey && preview.links.length > 0 && <span>Connected</span>}
          {showKey && preview.newLinks.length > 0 && <span className="tt-bridge">If captured</span>}
          {clear}
        </div>
      )}
    </>
  );
}
