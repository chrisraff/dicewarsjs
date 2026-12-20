import { useEffect, useRef } from 'preact/hooks';
import { useGameStore } from './hooks/useGameStore.js';
import { TableIcon } from './tabletopIcons.jsx';
import {
  GoalFigure,
  AttackFigure,
  BattleFigure,
  ReinforceFigure,
  TipsFigure,
} from './rulesArt.jsx';
import { BOARD_HINTS_LABEL, DICE_STYLE_LABEL, ROLL_ON_RESELECT_LABEL } from './SettingsPanel.jsx';

import { TableDialog } from './TableDialog.jsx';

export const RULES_SECTIONS = [
  {
    id: 'goal',
    eyebrow: 'Goal',
    heading: 'Take the whole board',
    Figure: GoalFigure,
    body: 'Conquer every territory to win. If nobody wins by the turn limit, it’s a draw. Open All player stats from Turn order to compare Land and Stock.',
  },
  {
    id: 'attack',
    eyebrow: 'Attack',
    heading: 'Preview before you roll',
    Figure: AttackFigure,
    body: `Pick one of your territories with at least 2 dice, then an adjacent enemy. The preview below the board shows your win chance and dice at turn end before and after a capture. Choose another enemy to compare targets. By default, select the same target again or choose Roll dice to attack. Turn off “${ROLL_ON_RESELECT_LABEL}” in Settings to require the button.`,
  },
  {
    id: 'battle',
    eyebrow: 'Battle',
    heading: 'Beat the defender’s total',
    Figure: BattleFigure,
    body: 'Both sides roll and add their dice. Ties go to the defender. Win and move all but one die into the captured territory. Lose and your stack drops to one die.',
    bullets: [
      'In Custom, “Your luck” adds one die for Lucky or two for Very lucky. On attack and defense, drop that many of your lowest rolls.',
      'Preview odds for 3 dice against 2 are 78% with fair dice, 89% with Lucky and 95% with Very lucky.',
    ],
  },
  {
    id: 'reinforce',
    eyebrow: 'Reinforce',
    heading: 'Stay connected',
    Figure: ReinforceFigure,
    body: 'Attack as often as you like. Choose End turn to earn one die per territory in your largest connected group. Select Largest group to highlight it. New dice land at random. Each territory holds 8 dice at most. Extras wait in Stock.',
  },
  {
    id: 'tips',
    eyebrow: 'Tips',
    heading: 'Read the board',
    Figure: TipsFigure,
    bullets: [
      `Count the dice in both stacks, up to four in each. On a numbered die, the number gives the total. Change ${DICE_STYLE_LABEL} in Settings to pick a view.`,
      `Enable ${BOARD_HINTS_LABEL} in Settings for dotted outlines around playable stacks and targets. With Show connections on, solid lines mark existing links and dashed lines show what a capture would connect.`,
      'Choose Clear, press Escape or click water to cancel your selection. In Largest group view, this first restores any preview.',
      'Keyboard players can Tab through their territories and eligible targets. Move with the arrow keys and select with Enter or Space. Tab from a previewed target to Roll dice. If Tab skips buttons on your Mac, use Option-Tab. Press E for End turn.',
    ],
  },
];

export function RulesModal({ store, onClose }) {
  const open = useGameStore(store, s => s.rulesOpen);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    // Claim Escape before the board, Settings and Quit see the same press.
    const handleKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <TableDialog store={store} kind="rules" onClose={onClose} initialFocus={scrollRef} recoverFocus>
      <header className="dw-rules-header">
        <h2 id="dw-rules-title">How to play</h2>
        <button
          type="button"
          className="dw-rules-close"
          onClick={onClose}
          aria-label="Close how to play"
        >
          <TableIcon name="clear" />
        </button>
      </header>

      <div
        ref={scrollRef}
        className="dw-rules-scroll"
        role="region"
        tabIndex={0}
        aria-label="The rules, in five parts"
      >
        {RULES_SECTIONS.map(({ id, Figure, eyebrow, heading, body, bullets }) => (
          <section key={id} className="dw-rules-sec">
            <div className="dw-rules-fig">
              <Figure />
            </div>
            <div>
              <div className="dw-rules-eyebrow">{eyebrow}</div>
              <h3>{heading}</h3>
              {body && <p>{body}</p>}
              {bullets && (
                <ul>
                  {bullets.map(tip => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ))}
      </div>
      <button type="button" className="tt-button tt-gold" onClick={onClose}>
        Got it
      </button>
    </TableDialog>
  );
}
