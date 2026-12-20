# Tabletop walkthrough

These screenshots show the production build running in Chromium and WebKit. The phone views use a 390-pixel viewport with room reserved for browser controls. See the [playtest checklist](../TESTING.md#phone-viewports-222) for other sizes and input methods.

## From setup to the first attack

Choose **Preview map** to see the board, your color and when you play. **New map** keeps the setup. Once play begins, choose one of your stacks and a neighboring opponent to see the odds and the reinforcement forecast.

| Home                                                               | Map preview                                                                         | Attack preview                                                                                    |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| ![New game with seven players and a medium map](tabletop/home.png) | ![Lavender starts with five territories and takes the first turn](tabletop/map.png) | ![Attack preview with Roll dice and End turn in reach below the board](tabletop/attack-phone.png) |

On this board, a successful attack would raise the largest connected group from four territories to five. The **74%** chance factors in the defender winning ties. Select the same target again or choose **Roll dice** to attack. Settings includes **Reselect target to roll** for players who prefer to use the button.

The amber territory at the top left has six dice. On the wider board below, four stand in front and two sit behind them. Each stack grows from the same spot as it gains dice.

On the phone above, **Auto** shows each total on one angled die. It does the same on a crowded map when stacks would be too small to read. Open [Dice style in Settings](tabletop/settings.png) to keep **Stacks**, **Angled**, **Face-on** or **Number** at any screen size, except that Stacks falls back to angled counts when no stack layout fits the map. The attack preview always shows both totals.

![The same attack on a wide screen, with the turn order beside the map](tabletop/attack.png)

Compare [the same map in round 11](tabletop/stacks.png). The top-left territory has changed hands and now holds eight blue dice. The front column still stands in the same spot.

Select the Dice Wars logo to return home. **Keep playing** closes the confirmation and preserves the pending attack.

## Comparing bots

**Arena** compares ratings over a series of games. **Tournament** offers all-player round robin and head-to-head elimination. During either run you can watch progress, stop the simulation or switch screens.

![The Arena roster and game count controls](tabletop/arena.png)

## Reviewing a game

The **Leaderboard** shows published results and recordings. Expand a match to see who played. **Watch** opens the replay and **Back** returns to the same spot in the standings. A bot keeps its symbol even when its seat color changes.

![Light theme with sortable standings and notable matches](tabletop/leaderboard.png)

After a win, choose **Home** to set up a new game or **History** to review your moves. The smaller **Try again** button starts the same board over. In Daily Conquest it says **Practice again**.

![Victory with Home and History above a smaller Try again button](tabletop/victory.png)

After a loss, **Try again** sits beside **Home**. You can still review **History** or open **How to play**. If you were eliminated while other players remain, choose **Spectate** to watch them finish.

| Tournament                                                                                                           | Replay                                                                                      | Results                                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ![Tournament setup with seven bots selected, Elimination chosen and six head-to-head games](tabletop/tournament.png) | ![Replay controls with a position slider, speed choices and Copy link](tabletop/replay.png) | ![Campaign chart and an option to spectate after elimination](tabletop/results.png) |
