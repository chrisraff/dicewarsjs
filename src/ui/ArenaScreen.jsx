import { BotCompetition } from './BotCompetition.jsx';

export function ArenaScreen(props) {
  return (
    <BotCompetition
      {...props}
      title="Arena"
      subtitle="Run a series of games to compare bot ratings and win rates."
      action="Run arena"
      counts={[5, 10, 25, 50, 100]}
      defaultCount={25}
    />
  );
}
