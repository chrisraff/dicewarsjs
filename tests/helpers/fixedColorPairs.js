/**
 * The stylesheet rules that paint text or an icon on a fixed colour of their
 * own, never a theme variable (#250). Each looks the same in every theme, so
 * no theme contrast test reaches it: tests/renderer/themes.test.js measures
 * each pair against `minimum`, and tests/ui/themeLiterals.test.js lets these
 * rules (and only these, besides its short brand-art list) carry opaque
 * colour literals. One list for both, so a rule cannot be allowed a literal
 * without also being measured.
 *
 * `ink` names the rule whose `color` is the foreground and `paint` the rule
 * whose `background` (a colour or a linear-gradient) it sits on, by exact
 * selector in `sheet` (a base name under src/ui).
 *
 * @module tests/helpers/fixedColorPairs
 */

const MEDALS = ".lb-rank:is([data-rank='1'], [data-rank='2'], [data-rank='3'])";

export const FIXED_COLOR_PAIRS = [
  // Primary actions on every screen (Roll dice, Play, Start…): button text.
  {
    name: 'gold button',
    sheet: 'tabletop',
    ink: '.tt-button.tt-gold',
    paint: '.tt-button.tt-gold',
    minimum: 'AA_TEXT',
  },
  // Leaderboard podium: the rank numeral on its medal. The shared rule paints
  // gold, and the second- and third-place rules swap in silver and bronze.
  { name: 'gold medal', sheet: 'leaderboard', ink: MEDALS, paint: MEDALS, minimum: 'AA_TEXT' },
  {
    name: 'silver medal',
    sheet: 'leaderboard',
    ink: MEDALS,
    paint: ".lb-rank[data-rank='2']",
    minimum: 'AA_TEXT',
  },
  {
    name: 'bronze medal',
    sheet: 'leaderboard',
    ink: MEDALS,
    paint: ".lb-rank[data-rank='3']",
    minimum: 'AA_TEXT',
  },
  // The Daily Conquest tile's badge holds only a calendar icon, so it is a
  // graphical object: 3:1 (WCAG 1.4.11), not the text ratio.
  {
    name: 'daily badge icon',
    sheet: 'dailyChallenge',
    ink: '.home-daily .daily-badge',
    paint: '.home-daily .daily-badge',
    minimum: 'AA_NON_TEXT',
  },
];
