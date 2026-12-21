// Preserve ascending edge order and draw once after filtering for reproducible replays.
export function randomAttack(game, player, accept) {
  const { adat, AREA_MAX } = game;
  const moves = [];
  for (let from = 1; from < AREA_MAX; from++) {
    const source = adat[from];
    if (!source.size || source.arm !== player || source.dice <= 1) continue;
    for (let to = 1; to < AREA_MAX; to++) {
      if (!source.join[to]) continue;
      const target = adat[to];
      if (target.size && target.arm !== player && accept(source, target)) {
        moves.push({ from, to });
      }
    }
  }

  if (!moves.length) return 0;
  const move = moves[Math.floor(game.random() * moves.length)];
  game.area_from = move.from;
  game.area_to = move.to;
}
