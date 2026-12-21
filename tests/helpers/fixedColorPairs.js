// Each exception to the theme token check must also pass the matching contrast test.
const medals = ".lb-rank:is([data-rank='1'], [data-rank='2'], [data-rank='3'])";

function pair(name, sheet, ink, options) {
  return { name, sheet, ink, paint: ink, minimum: 'AA_TEXT', ...options };
}

export const FIXED_COLOR_PAIRS = [
  pair('gold button', 'tabletop', '.tt-button.tt-gold'),
  pair('gold medal', 'leaderboard', medals),
  pair('silver medal', 'leaderboard', medals, { paint: ".lb-rank[data-rank='2']" }),
  pair('bronze medal', 'leaderboard', medals, { paint: ".lb-rank[data-rank='3']" }),
  pair('daily badge icon', 'dailyChallenge', '.home-daily .daily-badge', {
    minimum: 'AA_NON_TEXT',
  }),
];
