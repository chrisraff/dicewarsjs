import { BotCompetition } from './BotCompetition.jsx';

const FORMATS = [
  { id: 'round-robin', name: 'Round robin' },
  { id: 'single-elimination', name: 'Elimination' },
];

export function TournamentScreen(props) {
  return (
    <BotCompetition
      {...props}
      title="Tournament"
      subtitle="Pick a format and see which bot takes the crown."
      action="Start tournament"
      formats={FORMATS}
      counts={[1, 3, 5, 7]}
      defaultCount={3}
    />
  );
}
