import { useState } from 'preact/hooks';
import { getAIStrategiesByCategory } from '../ai/aiConfig.js';
import { getCommunityBotList } from '../arena/communityBots.js';
import { LUCK_LEVELS } from '../utils/config.js';
import { PLAYER_COLOR_NAMES, COLORBLIND_PLAYER_COLOR_NAMES } from '../renderer/constants.js';
import { SeatBadge } from './tabletopIcons.jsx';
import { SetupDialog } from './SetupDialog.jsx';

const { selfPlay, general } = getAIStrategiesByCategory();
const BOT_GROUPS = [
  { label: 'Self-Play', bots: selfPlay },
  { label: 'General', bots: general },
  {
    label: 'Community',
    bots: getCommunityBotList().map(bot => ({ ...bot, id: `community:${bot.id}` })),
  },
].filter(group => group.bots.length > 0);

/** Work on a draft so closing the sheet restores the exact previous setup. */
export function CustomGameDialog({ playerCount, assignments, luck, colorBlind, onApply, onClose }) {
  const [bots, setBots] = useState(assignments);
  const [level, setLevel] = useState(luck);
  const colors = colorBlind ? COLORBLIND_PLAYER_COLOR_NAMES : PLAYER_COLOR_NAMES;

  function assign(slot, id) {
    const next = bots.slice();
    next[slot] = id;
    setBots(next);
  }

  return (
    <SetupDialog
      title="Custom game"
      onClose={onClose}
      actions={
        <button className="home-primary" type="button" onClick={() => onApply(bots, level)}>
          Apply
        </button>
      }
    >
      <div className="custom-lineup">
        <div className="custom-luck">
          <div className="home-label">
            <b>Your luck</b>
          </div>
          <div
            className="home-choices"
            role="group"
            aria-label="Your luck"
            aria-describedby="dw-luck-blurb"
          >
            {LUCK_LEVELS.map(option => (
              <button
                key={option.id}
                type="button"
                aria-label={`Luck: ${option.name}`}
                aria-pressed={option.id === level}
                onClick={() => setLevel(option.id)}
              >
                {option.name}
              </button>
            ))}
          </div>
          <p id="dw-luck-blurb" aria-live="polite">
            {LUCK_LEVELS.find(option => option.id === level).blurb}
          </p>
        </div>
        {Array.from({ length: playerCount }, (_, slot) => (
          <div className="custom-seat" key={slot}>
            <span>
              <SeatBadge id={slot} colorBlind={colorBlind} />
              {colors[slot]}
            </span>
            {slot === 0 ? (
              <span>You (human)</span>
            ) : (
              <select
                aria-label={`Bot for ${colors[slot]} player`}
                value={bots[slot] || 'ai_default'}
                onChange={event => assign(slot, event.currentTarget.value)}
              >
                {BOT_GROUPS.map(group => (
                  <optgroup key={group.label} label={group.label}>
                    {group.bots.map(bot => (
                      <option key={bot.id} value={bot.id} title={bot.description}>
                        {bot.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </div>
        ))}
      </div>
    </SetupDialog>
  );
}
