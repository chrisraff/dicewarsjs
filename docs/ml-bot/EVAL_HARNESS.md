# Behavior evaluation

Use `behavior:profile` to generate reports and `behavior:separation` to compare them.
Reuse a name only for the same policy. The commands reject duplicate flags, malformed
per-run samples and conflicting policy paths. The design notes below record the original experiments.

> **Grounded:** the file:line citations below were verified against the source by a parallel
> code-map + two adversarial reviews (feasibility skeptic + completeness critic). Line numbers are a
> point-in-time anchor and **drift as files change** — the **symbol name** in each citation is the
> durable reference; if a line looks off, grep the symbol. (The `matchRunner.js` numbers here were
> re-synced after this PR's own `onTurn` JSDoc expansion shifted them.)
>
> **Scope honesty (the load-bearing caveat):** the five persona bots
> (Conqueror/Blitz/Expansionist/Predator/Survivor) **do not exist in the repo yet** — `BUILT_IN_BOTS`
> has exactly one generic `PPO` bot (`src/arena/builtInBots.js:44`). So this splits into two phases:
>
> - **Phase 1 — ✅ BUILT (2026-06-28):** the harness + its tests, validated on _existing built-ins_.
>   Shipped: the §6 engine signal (`onTurn(…, actingPlayerId)` in `matchRunner.js`),
>   `scripts/lib/behavior-core.mjs` (pure logic, 42 unit tests as of bite E1), `scripts/behavior-profile.mjs`
>   (`npm run behavior:profile`), `tests/behaviorCore.test.js`. Acceptance check (a **manual pilot**,
>   not an automated assertion — the exact Δ depends on field & budget): `Strategist` vs `Defensive`
>   separate on aggression / zero-attack-turn fraction with a CI excluding 0 at a small pilot budget.
>   Adversarially reviewed (kill-attribution timing, seat mapping, null-alignment) — clean.
> - **Phase 2a — ✅ BUILT + MERGED (PR #80, squash `8de26c9`, 2026-06-29, "bite E1"):** the harness
>   can now load a freshly-exported persona and gate it. `--bots`/`--control` accept a
>   `Name=path/to/weights.js` spec, loaded + parity-checked via the same `loadExportedPolicy → makeBC`
>   path as `ppo:gate` (`parseBotSpec` in `behavior-core.mjs`); when a profiled bot's name matches a
>   `PERSONA_SIGNATURES` key, its pre-registered signature is gated **PASS/FAIL** in the console + JSON
>   (`signatureDetail`), with the placeholder MDEs calibratable from the pilot via
>   `--mde axis:value,...` (`parseMdeOverrides`). Smoke-verified end-to-end against a persona-named
>   export. So the §8 persona rows are now **runnable** the moment the weight files exist — no harness
>   code change needed. **Review-hardened before merge** (4 PR-review agents + a 4-lens adversarial
>   verify, all clean): `parseMdeOverrides` rejects a **non-positive** MDE (an `--mde axis:0` would
>   have collapsed the `|Δ| ≥ MDE` gate to a bare significance test); a **fail-fast** pre-sweep check
>   rejects a profiled persona whose signature axis lacks an MDE (no more uncaught throw _after_ the
>   full sweep); `behaviorCore` tests 42→46 + a new spawn-based `tests/scripts/behaviorProfile.test.js`
>   pinning the CLI exit codes. CI green; full suite 1215.
> - **Phase 2b — Holm adjustment: ✅ LANDED (2026-07-05, Wave-0 item 2).** `stats.mjs` gained an exact
>   Student-t upper-tail `tSf` (Lanczos log-gamma + continued-fraction incomplete beta, scipy-pinned to
>   ~1e-8) and a generic `holmAdjust` step-down; `signatureDetail` now carries a one-sided p per axis in
>   the registered direction plus a signature-level p (AND rule = **max of the axis p-values**, the
>   intersection–union test); `holmSignatures` issues the family verdict with
>   **`confirmatoryPass = registered single-test gate AND Holm rejection`** (Holm may only tighten §3.2's
>   registered criterion, never loosen it — at the family's last rank Holm's α = 0.05 one-sided is weaker
>   than CI-excludes-0's one-sided 0.025). Family size m defaults to the registered count
>   (`SIGNATURE_FAMILY_SIZE` = the `PERSONA_SIGNATURES` entries, 4; PERSONAS §10.5 — "becoming 5
>   if the Blitz escalation fires" via `--holm-family 5`, growth-only), NOT the personas graded in
>   one invocation, so grading one-per-session cannot
>   quietly un-adjust the family; a signature with no comparable data keeps `p: null` — in the family,
>   never rejectable.
> - **Phase 2b (still TODO — separable follow-ups):** §3.6 determinism enforcement in the loader, the
>   §3.8 training-field-match assertion, the §3.5 `--melee` persona×persona separation matrix, `--csv`,
>   the territory _curve_/AUC + border-exposure axes, and the with/without-quarantine dual pass.

---

## 1. Key finding

The harness drives `runMatch` directly. Its [turn callback](#6-turn-callback) supplies the
post-turn board, acting seat and number of attacks, including a winning turn. Per-action
observations are built only for an explicit `onStep` consumer.

## 2. Metrics

Each metric is computed **per profiled bot, per game**, reduced to **one scalar per run** (a seed
block), then aggregated to **mean ± 95% CI across runs** via `meanCi` (`scripts/lib/stats.mjs:60-66`).
`pi` = the profiled bot's seat index. Feasibility tags use the reviewed taxonomy: _yes-from-existing_
(a stored signal), _harness-capture_ (wire an existing callback + accumulate — no engine change),
_derive-from-replay_ (re-simulate).

### 2.1 Core axes

| #   | Axis                  | Definition (per game)                                                     | Source            | Key file:line                                                              |
| --- | --------------------- | ------------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------- |
| a   | **Aggression**        | attacks per _active turn_ = `attacksMade / activeTurns(pi)`               | harness-capture   | `attacksMade` `matchRunner.js:347`; `activeTurns` from `onTurn` actor (§6) |
| b   | **Territory curve**   | `state.players[pi].territoryCount` sampled each `onTurn`, indexed by turn | harness-capture   | `onTurn` `:330`; `updatePlayers` in `StateManager.js`                      |
| c   | **Kills / game**      | opponents whose _last_ territory `pi` captured                            | harness-capture\* | elim flip `StateManager.js:122-128`; actor via `onTurn` (§6)               |
| d   | **Turns-to-win**      | `turnCount` over games `pi` won (unit = **player-turns**, not rounds)     | yes-from-existing | `winner` `:355`, `turnCount` `:357`                                        |
| e   | **Placement dist.**   | histogram of 1-based `placement`; + `avgPlacement`, `top1/top3`           | yes-from-existing | `placement` `:346`, `runMatch` final standings                             |
| f   | **Win% vs reference** | FFA win-rate with the reference bot (default `Lookahead`) in the field    | yes-from-existing | `winner` `:355`; CI via `meanCi`; paired via `pairedDelta`                 |

\* `c` becomes a pure `onTurn` computation with the §6 actor arg; without it, it is _derive-from-replay_
(a full second simulation per game via `trajectoryFromReplay` `trajectoryExport.js:246`).

**Corrections folded in (do not re-introduce):**

- **(a) aggression bias — the subtle one.** `runBotTurn` emits the turn-end STOP step only when
  `phase !== GAME_OVER`; a _winning_ turn returns early at `matchRunner.js:99` and emits **no STOP**.
  So counting active turns as "# STOP steps" undercounts by exactly 1 on every game the bot wins, while
  the winning attacks _are_ counted — inflating aggression **in proportion to win rate**, which differs
  across personas and would contaminate the comparison. **Fix (shipped):** count active turns from
  `onTurn` firings attributed to `pi` (§6 actor arg), which include the victory turn. (The pre-§6
  alternative, had the engine been left untouched, was `activeTurns = stopCount + (result.winner === pi ? 1 : 0)`
  — no longer needed.) Documented in the metric, not silent.
- **(b) k=0 gap.** `onTurn` first fires _after_ turn 1, so there is no initial-board sample. Seed index
  0 from the `createGame` initial state (`GameRunner.js:37-68`) before the loop, or document the curve
  starts at k=1. The JSON example's `t0` is the seeded initial state, not an `onTurn` sample.
- **(d) unit.** `turnCount` increments once per _player-turn_ (`matchRunner.js:329`), **not** per full
  round (`state.turnNumber`). A valid, consistent cross-bot axis — but label the unit so "turns" is not
  misread as rounds.

### 2.2 Style / "turtle" axes — added by review (the personality discriminators)

The original six axes **cannot reveal a bot that wins by sitting on a dice pile** — exactly the turtle
behavior observed in playtesting. These are all cheap from existing signals and are first-class, not
diagnostics:

| #   | Axis                        | Why it discriminates                                                 | Source            | Key file:line                                                   |
| --- | --------------------------- | -------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------- |
| g   | **Avg dice reserve**        | the turtle's signature — sits on a big pile                          | harness-capture   | `diceCount` `StateManager.js:112-117`; `finalDice` `:345`       |
| h   | **Dice per territory**      | turtle (dense, high) vs expansionist (thin, low)                     | harness-capture   | same as (g) ÷ (b)                                               |
| i   | **Capture efficiency**      | `attacksWon/attacksMade` — cautious (high) vs reckless (low)         | yes-from-existing | `attacksWon` `:348`                                             |
| j   | **Zero-attack-turn frac.**  | clearest pass-turn / turtle signal                                   | harness-capture   | `onTurn` with zero attacks                                      |
| k   | **Border exposure**         | turtle clusters to shrink frontier vs aggressor                      | harness-capture   | `isBorder` `botState.js:50`, or recompute from `onTurn` state   |
| l   | **Largest connected group** | "connectivity economics" the Expansionist reward targets             | yes-from-existing | `connectedTerritories` `botState.js:74` / player `largestGroup` |
| m   | **Survival time / length**  | Survivor survives long _even when losing_ (all games, not just wins) | harness-capture   | `eliminated` flip in `onTurn` (`StateManager.js:122-128`)       |
| n   | **Territory AUC**           | **scalar** reduction of (b) so it flows through `pairedDelta`        | harness-capture   | integrate the (b) curve (mean or normalized AUC)                |

**(n) is not optional — it fixes an internal contradiction:** the persona table assigns Expansionist
the signature "territory HIGHER," but a curve cannot go through `pairedDelta`/`classifyGate`. Reducing
the captured curve to a scalar AUC (or net-territory mean) makes Expansionist's (and Survivor's
territory aspect) `signaturePass` actually computable.

**Dropped as redundant:** `attacksPerGame` as a separate paired axis — it is ≈ aggression × mean active
turns and adds nothing over the turn-normalized axis. Derive on demand if ever needed.

> **Shipped in Phase 1 (vs this design list):** `behavior-core.mjs`'s `AXES` implements g
> (`avgDiceReserve`), h (`dicePerTerritory`), i (`captureEfficiency`), j (`zeroAttackTurnFrac`), l
> (`largestGroup`), m (`survivalTurn`), plus the core a/c/d/e/f (incl. c `kills`) and `avgTerritory` (the scalar reduction
> of (b) that stands in for the territory AUC (n)). **Not yet implemented:** the full territory _curve_,
> a separate `territoryAuc`, and **(k) border exposure** — these are Phase-2 / future axes, not part of
> the shipped profiler.

> **Added 2026-07-05 — the §10.4 clock-hack cluster** (PERSONAS.md §10.4): three descriptive
> tripwire axes in `AXES` — `truncationRate` (games hitting the cap, `winner === null`),
> `nearCapDeathRate` (self-elimination within `NEAR_CAP_WINDOW = 50` player-turns of the cap), and
> `lateGameAggressionSpike` (late-window vs whole-game per-turn attacks; `null` when the game never
> nears the cap). They ride the paired-Δ machinery like any axis but are **excluded from
> `SIGNATURE_AXES`/Holm/the A/A noise floor** — they gate the placement-arm reward hack via
> `evaluateClockHack()`/`CLOCK_HACK_TRIPWIRES` (a KILL-gate, §10.8), not a persona signature.

> **Added 2026-07-06 — the §10.3 scavenge co-read cluster** (PERSONAS.md §10.3, the vulture-hack
> guard): three per-kill axes in `AXES` — `killVictimTerr` (the victim's territory count as of the
> end of the player-turn immediately before the killing blow), `killVictimOneTerrTurns` (the
> victim's consecutive observed player-turns at exactly 1 territory before it), and — added by
> #126 — the derived `killVictimOneTerrFrac` (the kill-steal rate: the fraction of the game's
> observed kill victims that entered the killing turn at exactly 1 territory; unobserved victims
> are excluded from numerator AND denominator). Captured via per-player trackers in `makeCapture`
> that ingest every post-turn state AFTER kill detection reads them, so a bot that softens a
> 3-territory victim itself during the killing turn reads 3 (hunter), never the post-kill 0 —
> while a vulture's kills read as long-doomed 1-territory snipes. Per-game scalars are
> means/fractions over the game's observed kill victims (`null` on no-kill games, the winners-only
> sparsity pattern; a kill on the game's first observed turn records nulls and is excluded). Like
> the §10.4 cluster they are excluded from `SIGNATURE_AXES`/`SEPARATION_AXES`/Holm/the A/A noise
> floor. Reading caveats: read the axes jointly (third-party softening the turn before the kill
> reads victimTerr ≈ 1 with a LOW streak; true vulture prey reads a HIGH streak), and the streak's
> raw magnitude scales with live-seat count (paired Δ on an identical field cancels it; absolute
> thresholds must be field-size-calibrated). `assertPairableReports` also now fails loud on a
> perRun **axis-set drift** across reports, so a pre-§10.3 report can't silently pair as "no data"
> even under `--allow-sha-drift`.

> **Added 2026-07-06 (#126) — the §10.3 scavenge tripwire panel, as built.** The cluster is gated
> mechanically, superseding #123's descriptive-only panel (reconciled maintainer ruling — tripwires
> ARE the pre-committed §10.8 Predator kill condition, with thresholds calibrated from innocent-bot
> profile data rather than guessed). `evaluateClockHack`'s body is now the generic
> `evaluateTripwirePanel(vsComparator, tripwires)` (a behavior-identical refactor; the §10.4
> wrapper defaults `CLOCK_HACK_TRIPWIRES`), and `evaluateScavenge` runs the same evaluator over
> `SCAVENGE_TRIPWIRES`: `killVictimOneTerrFrac` HIGHER ≥ 0.31 (primary), `killVictimOneTerrTurns`
> HIGHER ≥ 5.64 (primary), `killVictimTerr` LOWER ≥ 0.91 (co-signal — corroborates, never kills
> alone). The joint-reading caveat is handled per-tripwire, not globally: third-party softening on
> the player-turn immediately before the kill reads streak = 1 (earlier same-round softening can
> read up to fieldSize − 1 player-turns, so the streak primary's residual false-fire defense is
> the calibrated threshold too) and `killVictimTerr` only corroborates, while the frac primary —
> which innocent opportunistic finishing DOES reach — takes its false-fire defense from the
> innocent-bot-calibrated threshold (Survivor, the kill-stealing-adjacent negative control, is
> exactly what it is bounded against). Same firing semantics as §10.4: paired Δ vs the run's
> `--control` clears the threshold AND the 95% CI excludes 0 in-direction; KILL = any primary,
> protocol-binding for Predator arms only (printed as context for every other bot; no exit-code
> change). The CLI prints a "Scavenge tripwire (§10.3)" panel (verdict + `kills` mean as context +
> own mean, Δ [CI], FIRED/clear per tripwire) and `--json` carries `bots[].scavenge` (a
> `clockHack`-shaped block, re-added now that it holds computed verdicts; `null` for the control).
> **Thresholds RATIFIED 2026-07-06 (Ivan)** from the #126 calibration run — v2 Survivor + Lookahead
> vs the Conqueror base at 10×30×6 (5400 matches, 0 quarantined, exit 0), both innocents **clear**
> on the drafts (no false fire). Rule per axis: max(draft, largest innocent-bot |Δ| + its CI
> half-width), rounded up to 2 decimals → **0.31** (Lookahead |−0.274| + 0.032), **5.64** (Lookahead
> |−4.888| + 0.744), **0.91** (Lookahead 0.825 + 0.081) — every binding extreme was Lookahead's, in
> the opposite (innocent) direction, so the ratified bars kill only on unambiguous vulture behavior.
> Field note: Lookahead is a profiled bot here, so its default-field seat went to **Strategist**
> (`--opponents Default,Adaptive,Example,Expectimax,Strategist --reference Expectimax`) — **Wave-2
> Predator grading must profile in this same field** to pair against the calibration report
> (`assertPairableReports` hard-checks `opponents`/`opponentSpecs`). The [D-32] Predator kills bar,
> recomputed in this field: 15% × v2 Survivor's realized 1.725 mean kills = **+0.26**.

---

## 3. Statistical design — the part that makes "distinct" mean something

This section is new (the draft had none) and is where both reviews put their highest-severity findings.

### 3.1 Aggregation & the unit of replication

Per axis: collect one scalar per **run** (a seed block of `games` matches), then `meanCi(perRun[])`.
**Critically, `meanCi`'s `n` is the RUN count, not the game count** — CI half-width is driven by
_between-run_ variance / √runs. More games per run shrinks within-run noise; only more _runs_ tightens
the CI. Budget both deliberately.

### 3.2 Minimum detectable effect (MDE) — no "trivially significant" passes

`signaturePass = "the expected-direction CI excludes 0"` will fire on a behaviorally meaningless
difference (e.g. aggression Δ 0.1 with CI [0.05, 0.15]) once games are plentiful — defeating the whole
point. **Require both:**

```
signaturePass(axis) := |delta| >= MDE(axis)  AND  CI excludes 0  (in the expected direction)
```

Pre-register a practical MDE per axis (e.g. aggression ≥ ~1 extra attack/turn; kills ≥ ~0.5/game;
turns-to-win ≥ ~15%). These are placeholders to **calibrate from a pilot**: run a few runs on the
trained personas, estimate between-run SD per axis, then solve `runs` (and `games`/run) for a CI
half-width comfortably under the MDE. State the resulting budget in the run log; do not hard-code
20×150 without that check.

### 3.3 Multiplicity — one hypothesis per persona

5 personas × ~12 axes ≈ 60 CIs at per-axis 95% inflates family-wise error badly. **Pre-register exactly
one confirmatory signature hypothesis per persona** (a named axis, or an explicit AND-conjunction like
Blitz's "aggression HIGHER **and** turns-to-win LOWER") _before_ running. That bounds the confirmatory
family to ~5 tests; apply **Holm** across those 5. **All other axes are descriptive** (reported, not
pass/fail). `PERSONA_SIGNATURES` encodes the one hypothesis + AND/OR rule per persona.

> **As built (2026-07-05):** each signature's p-value is **one-sided in the registered direction**
> (t = paired Δ/SE at df = paired n − 1, exact t tail via `tSf`); an AND-conjunction takes the **max**
> of its axis p-values (intersection–union test — valid at level α without further correction);
> `holmAdjust` runs the step-down at family-wise α = 0.05 with m = the registered family size
> (`SIGNATURE_FAMILY_SIZE` = the `PERSONA_SIGNATURES` count, overridable upward via `--holm-family`);
> the shipped verdict is `confirmatoryPass = single-test gate (§3.2) AND Holm` — see the Phase-2b
> status note at the top for the loosening-guard rationale. Zero paired SE (identical diffs, a
> real event on quantized axes at small kept-n) floors the in-direction p at the **sign-flip
> permutation bound 2⁻ⁿ** (n identical signs are at most that much evidence — never p = 0, which
> would clear every threshold even at n = 2 where the bound 0.25 clears none); anything else is
> p = 1. Known approximation, documented not changed: at **runs ≥ 32** the §3.2 CI gate's `tCrit`
> falls back to the normal 1.96 (effective one-sided ≈ 0.03, slightly looser than the exact p the
> Holm path computes); every registered budget (10–20 runs) uses the exact tabulated t, so this
> only matters if a future protocol registers > 31 runs — extend the table/invert `tSf` first.

### 3.4 Null-run policy (winners-only axes)

Turns-to-win is `null` for any run where the bot never won — and `pairedDelta`
(`ppo-gate-core.mjs:31-41`) throws on length mismatch and silently mis-pairs if one side drops a run.
**Policy:** when _either_ persona or control yields `null` at run `i`, drop index `i` from **both**
arrays before pairing (preserves alignment); emit the reduced `n`. Or require a minimum win count per
block. Applies to any winners-only axis.

### 3.5 Pairing — honest about its strength

The draft claimed "the same paired logic `ppo:gate` uses." **It is weaker than that** and the spec must
not overclaim: `ppo:gate` pairs candidate and bar _within one game_; profiling each persona in its
**own** field shares only the map **seed** with the control, not the same opponents/interactions.

**Recommended design — fixed standard opponent field, honest seed-level pairing.** Profile each persona
(and the control) in an **identical** opponent field (same opponents, same reference, same seeds, full
seat rotation). Every persona then faces the _same_ opponents → clean, comparable signatures; pairing is
**seed/map-level** (documented as such), and §3.2's power sizing accounts for the extra variance. This
is preferred over co-seating because co-seating changes _what opponents each persona faces_ (a Predator
seated among 4 aggressive personas has a different kill rate than vs standard opponents) — contaminating
the very signatures we measure.

**Secondary "melee" mode for persona×persona separation.** To answer "are the five distinct from _each
other_" (not just from Conqueror), add an optional mode that co-seats all personas + control in one
shared field and emits a persona×persona `pairedDelta` matrix (judged by paired-diff CI excluding 0 with
MDE — _not_ marginal-CI overlap, which is the weaker test). This mode accepts interaction by design and,
as a bonus, is ~N× cheaper than N separate sweeps — but it is for the separation matrix, not the clean
signatures.

> **As built (2026-07-05, Wave-0 item 3):** the PERSONAS §10.5 profile-pairing matrix — NOT this
> melee mode. `npm run behavior:separation` (`scripts/behavior-separation.mjs`) consumes one or more
> `behavior:profile --json` reports — which now persist per-run axis arrays (`bots[].perRun`) plus
> `config.gitSha` and `config.generatedAt` provenance — and judges every pair of profiled bots on the
> registered axes: aggression 0.3, turnsToWin 5.0, avgPlacement 0.4 (the calibrated `DEFAULT_MDE`
> values, `--mde`-overridable), and kills at the §10.3 relative bar (15% of the pair's lower-kills
> side over the paired runs; an explicit `--mde kills:X` reverts it to absolute; a comparator that
> never kills makes the bar uncalibrated and the axis fails CLOSED rather than collapsing to a bare
> significance test). SEPARATED on an axis means the paired-Δ 95% CI excludes 0 — two-sided, since
> distinctness has no registered direction, so none of the §3.3 one-sided/Holm machinery applies —
> AND |Δ| ≥ MDE. Cross-report pairing hard-fails on any config mismatch — including
> `opponentSpecs`, so two fields with the same opponent NAMES but different weights files never
> pair — and on git-SHA drift (§10.5: cross-time "pairing" is not pairing); a profile run from a
> dirty working tree stamps `<sha>-dirty`, which counts as drift even when identical across
> reports (two dirty trees are not known behavior-identical). `--allow-sha-drift` downgrades the
> SHA check to a warning for known behavior-identical commits. `--require-separated` exits 2
> unless every SHIPPED-ROSTER pair separates on ≥ 1 registered axis — the roster defaults to the
> `PERSONA_SIGNATURES` names plus the shipped base `Conqueror` (§10.5's "every shipped pair"
> includes base×persona pairs), `--shipped A,B,...` names it explicitly for versioned arm names,
> a gate with fewer than 2 roster bots exits 1 (gating nothing must fail loud), and a
> non-comparable roster pair fails the gate (fail closed). Overriding a separation-axis MDE is a
> deviation from the registered protocol and is labeled loudly (stderr WARNING,
> `config.mdeOverridden`, and the gate verdict line). The co-seated `--melee` mode above remains
> a Phase-2b deferral (it answers a different question).

### 3.6 Determinism

Pairing, reproducibility, and the byte-identical-JSON test all assume bot decisions are a pure function
of state. The engine RNG is seeded, but a PPO policy in **sampling** mode (or any bot using
`Math.random` for tie-breaks) breaks this. **Require profiled bots to run in greedy/argmax inference**
and assert no internal RNG — enforce in the persona loader, not just the smoke test. Post-#151 the
NC1 same-seed control (§3.9) doubles as the _runtime_ tripwire for this invariant: a bot that
smuggled in `Math.random` reintroduces entropy the seeded field no longer has, so its same-seed
self-Δ goes nonzero and `behavior:preflight` **HALTs** ([D-34]). Note the halt condition is the
zero-noise invariant itself, not the Holm BIASED verdict — entropy is symmetric (~zero mean) and
cannot fire a bias test (verified live: a `Math.random` bot reads INCONCLUSIVE on every axis).

### 3.7 Quarantine — don't bias the metric you're measuring

Dropping games where the profiled bot hit `maxMovesHit` removes its _most aggressive_ turns (100 attacks
in one turn) → biases aggression **down**; and an opponent's forced-end distorts the game but isn't
caught if you only check the profiled seat. **Policy:** quarantine on **any** seat's forced-end counters
(`errors|invalidMoves|maxMovesHit > 0`, D-14, `matchRunner.js:349-351`), **report the quarantine rate
per persona** (shipped: `config.quarantine.ratePerBot` + a per-bot terminal warning when a bot's sample
is reduced or fully gutted). **Phase 2 / TODO:** emit profiles **both with and without** quarantine in
one run so a systematic shift is visible; today use the `--no-quarantine` flag for the unfiltered pass.

### 3.8 Training-field match (fixed-field-exploitation guard)

Per the task-A caveat, a persona trained at a given `playerCount`/`maxAreas`/`dicePerArea` can look
artificially strong or distinct if profiled at a _different_ field size. **Record those three with each
persona's weights and have the harness ASSERT the profiling field equals the training field — hard error
on mismatch**, not an open question. (Field-size model, as shipped: the **reference is one of the
`--opponents`**, not a separate seat — `fieldSize = opponents.length + 1` (the +1 is the profiled seat).
So a 7-seat field = `DEFAULT_PLAYER_COUNT` means **6 opponents (the reference among them) + 1 profiled**.
The shipped _default_ `--opponents` list has 5 entries → a 6-seat field; pass 6 opponents to profile at
the full 7.)

### 3.9 Negative controls & the launch pre-flight

> **As built (2026-07-05, Wave-0 item 5):** `npm run behavior:preflight`
> (`scripts/behavior-preflight.mjs`) — the zero-GPU gate an operator runs BEFORE a persona-retrain
> wave. It bundles the three checks PERSONAS §10.5/§10.7 register and exits 0 (CLEAR) / 1 (usage) /
> 2 (HALT):
>
> 1. **Probe pre-flight (#97 path).** With `--weights <eval-*.weights.js>` it (a) loads +
>    parity-checks the checkpoint through the exact `loadExportedPolicy → makeBC` path the mid-run
>    probe uses, and (b) asserts a fixture-LESS load is rejected loud (`parity fixture not found`) —
>    the invariant that keeps fixture-less league snapshots ([D-22]) out of the probe (DECISIONS'
>    "an earlier plan's silent failure"). The NC1 A/A below then profiles the loaded net end-to-end,
>    so "profile one existing eval checkpoint end-to-end" is genuinely exercised, not simulated. A
>    load failure, a non-firing fixture-less guard, or a fixture-less rejection by an UNEXPECTED
>    (non-`parity fixture not found`) error — which would not prove the intended guard fired — HALTS.
> 2. **Negative control 1 — A/A signature noise floor** (`signatureNoiseFloor`, PERSONAS §10.5(1)).
>    Profile the base against ITSELF (two passes at the SAME seeds) and judge the paired 95% CI on
>    every registered `SIGNATURE_AXES` (`aggression`, `turnsToWin`, `avgTerritory`, `kills`,
>    `avgPlacement`) against the ±MDE/3 floor. The base is deterministic and the maps are seeded, so
>    the two passes differ ONLY by the heuristic opponents' unseeded `Math.random` (§3.6); pairing
>    over the shared maps cancels map variance and isolates exactly the noise the paired signature
>    gate also can't cancel — the same "unseeded-opponent" noise NC2 measures on strength.
>    **Post-#151 note (2026-07-08):** issue #151 seeded every built-in bot (`game.random()`), so a
>    built-in opponent field now yields IDENTICAL arms — `zeroNoise` fires by construction, the noise
>    floor reads zero, and NC1 degenerates to a harness-determinism check (nonzero self-Δ =
>    reintroduced entropy). The paragraph above describes the pre-#151 noise model; NC1 is now
>    **re-registered as exactly this harness-determinism tripwire, enforced as a HALT** ([D-34],
>    ratified 2026-07-09): the pre-flight exits 2 on ANY same-seed divergence (`zeroNoise === false`,
>    which requires per-axis Δ exactly 0 AND CI exactly 0 — so a constant deterministic offset can't
>    masquerade as zero noise). The residual _sampling_-noise floor the paired gate still needs is
>    read directly off the gate's own different-seed CIs, not off this same-seed control. (The
>    equivalence-+-Holm criterion below is unchanged but is NOT the tripwire's decision rule — it
>    detects a _systematic_ mean shift and was built not to fire on symmetric noise, which is what
>    entropy looks like; it stays as the which-axis/how-big adjudication layered on top.)
>    **Criterion (the registered "|Δ| < MDE/3" made statistically sound):** two refinements keep a
>    _stochastic_ A/A from crying wolf while still catching a _systematic_ bug. (1) **Equivalence, not
>    a raw point test:** judging the point estimate false-halts a winners-only, high-variance axis
>    (`turnsToWin`'s per-run swings ≫ tol at feasible run counts even when the TRUE self-difference is
>    0 — the live n=8 A/A on the v3 base measured Δ ≈ −4.7 ± 9.1 there, pure noise), so an axis
>    **CERTIFIES** only when its paired 95% CI ⊆ ±tol. (2) **Holm-corrected BIASED:** declaring bias
>    from one stochastic A/A is a hypothesis test — run per-axis at the CI's ~5% it false-fires
>    ~1-in-11 across the five signature axes, and DEGENERATES back to the point test (1) removed when a
>    small-n CI collapses (identical quantized diffs → SE 0 → zero-width CI). So **BIASED** requires a
>    Holm-significant (family-wise α) "self-difference beyond ±tol" p-value (a zero-SE CI is capped at
>    the 2⁻ⁿ sign-agreement bound, never 0), else **INCONCLUSIVE**. Among verdicts only BIASED halts;
>    INCONCLUSIVE / NO DATA never do (`certified` = every axis CERTIFIED) — but note the [D-34]
>    entropy halt below is a separate, stricter condition that fires on any divergence regardless of
>    verdict. The family-wise false-HALT rate is ≤ α and → 0 as runs grow, so a true-null self-A/A
>    CLEARs **with high probability** (not a guaranteed CLEAR — a systematic bug's Δ has a t that
>    grows with n and survives Holm; sampling noise does not). `--mde` / `--divisor` overrides are
>    labeled a non-registered floor.
>    **Sample-health guards (`summarizeAaSample`):** a base that LOADS but force-ends its games has
>    them quarantined to NO DATA on every axis — that **HALTS** ("the control could not run"), not a
>    soft exit-0 "uncertified" (advising "add runs" when more games would just force-end too). And
>    post-#151 identical arms are the EXPECTED state, so the old "vacuous CERTIFIED" warning inverted
>    into the [D-34] tripwire: `zeroNoise === true` (every signature axis Δ = 0, CI = 0) is the pass
>    condition — NC1 certifies harness determinism — and `zeroNoise === false` on a same-seed A/A
>    **HALTS** as reintroduced entropy. Per-arm live-run / quarantine counts ride the report and
>    `--json` (`nc1Sample`).
> 3. **Negative control 2 — test-retest noise floor.** NOT re-run here; it is
>    `ppo:curve --test-retest` (§ STRENGTH_CURVE.md), which records
>    `strength.meta.json → testRetest.spreadPp`. `--curve <strength.jsonl|.meta.json>` surfaces the
>    recorded spread; otherwise the pre-flight prints the command to produce it.
>    **Post-#151 ([D-34]):** re-grading a deterministic argmax net against the now-seeded built-in
>    field at identical seeds is byte-identical, so a same-commit retest's spread is **exactly 0** —
>    the same class of harness-determinism check as NC1, not an opponent-noise floor. A nonzero
>    spread means reintroduced entropy OR a benign cross-commit re-grade (the curve walker tolerates
>    gitSha drift across sessions with a startup note), which is why the pre-flight surfaces a
>    recorded nonzero spread with a caveat instead of halting on it — the enforced same-process
>    tripwire is NC1. The genuine sampling-noise floor is the paired gate's own different-seed CIs.
>
> NC3 (control-arm-vs-base through all four signatures) needs the Wave-1 control arm and stays out
> of this pre-flight. The shared seed×rotation sweep is extracted to `scripts/lib/behavior-sweep.mjs`
> so NC1 runs the IDENTICAL path personas are graded on (a re-implementation would test a copy).

---

## 4. Architecture

Two files, mirroring the `ppo-gate.mjs` (CLI) / `ppo-gate-core.mjs` (pure, unit-testable) split:

- **`scripts/behavior-profile.mjs`** — CLI: arg parse, bot enumeration, output (JSON/CSV/table); drives
  the sweep via `behavior-sweep.mjs`.
- **`scripts/lib/behavior-sweep.mjs`** — the seed×rotation sweep over `runMatch` (extracted 2026-07-05,
  Wave-0 item 5, so `behavior:preflight`'s A/A runs the IDENTICAL path). `behavior:profile` output is
  byte-identical to the pre-extraction inline sweep.
- **`scripts/behavior-separation.mjs`** / **`scripts/behavior-preflight.mjs`** — the §10.5 pairing matrix
  and the Wave-1 launch pre-flight (probe path + negative controls, §3.9), both over the same core/sweep.
- **`scripts/lib/behavior-core.mjs`** — pure logic (no arena, no I/O): per-game extraction, per-run
  aggregation, MDE/multiplicity decision, persona-vs-control + persona×persona comparison + the A/A
  noise floor. Unit-testable like `ppo-gate-core.mjs`.

Lives under `scripts/` (offline analysis CLI like `arena-sweep.mjs`), not `src/`.

### Public API (`behavior-core.mjs`) — as shipped

```
// Capture one game with onTurn. onStep is available for callers with older turn callbacks.
makeCapture(playerIndex) -> { capture, onTurn, onStep }

// Extract a profile from the completed match and its capture.
profileGameFromCapture(result, playerIndex, capture) -> GameProfile   // throws on a misaligned capture
//   GameProfile: { won, placement, turnsToWin|null, attacksMade, aggression|null,
//                  captureEfficiency|null, avgDiceReserve|null, avgTerritory|null,
//                  dicePerTerritory|null, largestGroup|null, kills, survivalTurn,
//                  zeroAttackTurnFrac|null }   // null = no qualifying turn/attack this game (≠ 0)

reduceRun(profiles[]) -> Record<axis, number|null>      // one scalar per AXES key per run
summarizeAxis(perRunValues[]) -> { mean, ci, n } | null // mean ± 95% CI; n = RUN count (§3.1)
alignDropNull(a[], b[]) -> { a[], b[], n }              // drop indices null on either side (§3.4)
compareAxis(personaRuns[], controlRuns[]) -> { delta, ci, lo, hi, se, verdict, n } | null  // paired Δ (se: paired stderr for the t statistic)
compareToControl(personaRuns[], controlRuns[]) -> Record<axis, compareAxis-result | null>
signatureDetail(signature, vsControl, mde) -> { pass, rule, p, axes[] }  // per-axis meetsMde/sigInDir/ok/p; p = one-sided IUT p (§3.3)
signaturePass(signature, vsControl, mde) -> boolean     // = signatureDetail(...).pass; THROWS w/o MDE
holmSignatures(entries[], {alpha, familySize}) -> { alpha, familySize, results[] }  // §3.3 family verdict; confirmatoryPass = pass AND Holm
killsPairMde(aKills[], bKills[]) -> { mde|null, comparatorMean|null }  // §10.3 relative kills bar: 15% of the pair's lower side; null = uncalibrated (fails closed)
separationPair(aRuns[], bRuns[], mde, {axes, relativeKills}) -> { separated, comparable, onAxes[], axes[] }  // §10.5 pairwise separation: two-sided paired CI + MDE
assertPairableReports([{path, report}]) -> { shaDrift|null }  // §10.5 identical-field/seeds contract; THROWS on config mismatch / duplicate bots / missing perRun
signatureNoiseFloor(armA[], armB[], mde, {divisor=3, axes, alpha=0.05}) -> { pass, certified, divisor, alpha, axes[], biased[], inconclusive[], noData[] }  // NC1: A/A vs ±MDE/3 — CERTIFIED (CI ⊆ band) / BIASED (Holm-significant beyond band, family-wise α; zero-SE capped at 2⁻ⁿ) / INCONCLUSIVE / NO DATA; BIASED halts (which-axis detail — the [D-34] entropy halt below catches any divergence first)
summarizeAaSample(armA, armB, nc1, {minLiveRuns=2}) -> { playedA, quarantinedA, liveRunsA, playedB, quarantinedB, liveRunsB, insufficient, zeroNoise }  // NC1 sample health: insufficient (quarantine gutted the control ⇒ HALT) / zeroNoise = per-axis Δ 0 AND CI 0 (post-#151 the EXPECTED identical-arms state; false on a same-seed A/A ⇒ reintroduced entropy ⇒ HALT, [D-34])
isLiveRun(run) -> boolean  // a reduced run carries data (winPct != null; a 0%-win run is live, not "no data")
SIGNATURE_AXES  // deduped union of every PERSONA_SIGNATURES axis — the axes the A/A gates on
parseBotSpec(spec) -> { name, weightsPath|null }        // "Name" (built-in) vs "Name=weights.js"
parseMdeOverrides(str, base=DEFAULT_MDE) -> Record<axis, number>  // "--mde axis:val,..." merged over base

AXES                   // the canonical axis-key list (single source of truth)
PERSONA_SIGNATURES     // persona -> { axes: [{ axis, direction }], rule: 'AND'|'single' }   (gated when a profiled bot's name matches)
SIGNATURE_FAMILY_SIZE  // registered Holm family size m = the PERSONA_SIGNATURES count (§3.3)
SEPARATION_AXES        // the registered §10.5 pairwise axes: aggression, turnsToWin, avgPlacement, kills
KILLS_MDE_FRACTION     // 0.15 — the §10.3 relative kills bar
SHIPPED_BASE           // 'Conqueror' — the shipped base; the ship gate unions it into its default roster
DEFAULT_MDE            // partial Record<axis, number>; a signature axis MUST have an entry (else throws)
```

(`stats.mjs` supplies the primitives: `tSf(t, df)` — exact Student-t upper tail — and
`holmAdjust(tests, {alpha, familySize})` — the generic named-family step-down.)

> **Not yet built (Phase 2b / future):** `aggregateCurves` (territory _curve_ alignment/padding),
> `separationMatrix` (§3.5 persona×persona melee), and the `--melee`/`--csv` CLI modes. The shipped
> `summarizeAxis` is the `aggregateRuns` thin-`meanCi` wrapper the draft named. The terminal-stat math
> (`avgPlacement`, win%, capture-efficiency) is computed in `behavior-core.mjs` directly; extracting a
> shared helper from `arenaRunner.js:130-168` remains a **TODO** (the one duplication the review
> flagged). Weight-file bot loading + the signature PASS/FAIL verdict + `--mde` calibration are built
> (Phase 2a, "bite E1"); the **Holm adjustment across the confirmatory family is built** (2026-07-05,
> Wave-0 item 2 — `holmSignatures` + `--holm-family`, see the §3.3 as-built note); the **§10.5
> profile-pairing separation matrix is built** (2026-07-05, Wave-0 item 3 — `behavior:separation`,
> see the §3.5 as-built note; the `separationMatrix` named above refers to the still-unbuilt §3.5
> co-seated melee, a different question); and the **launch pre-flight + negative controls 1–2 are
> built** (2026-07-05, Wave-0 item 5 — `behavior:preflight` + `signatureNoiseFloor`, see §3.9).

### CLI

```
node scripts/behavior-profile.mjs \
  --bots Blitz=ml/runs/ppo-blitz/blitz.weights.js \   # profiled seat(s): built-in name OR Name=weights.js
  --control Conqueror=ml/runs/ppo-conqueror/conqueror.weights.js \  # matched control; auto-injected into the profiled set
  --opponents Default,Defensive,Strategist,Adaptive,Expectimax,Lookahead \  # fixed FFA filler; MUST include the reference
  --reference Lookahead \                              # win%-vs-ref; one of --opponents (fills a seat in every field)
  --mde aggression:1.5,turnsToWin:8 \                 # CALIBRATE the signature thresholds from the §3.2 pilot
  --runs 20 --games 150 \                             # CALIBRATE runs/games via the §3.2 pilot, don't hard-code
  --no-quarantine \                                   # run a second, unfiltered pass (§3.7)
  --holm-family 5 \                                   # registered Holm family m (default: PERSONA_SIGNATURES count; §3.3)
  --json                                              # JSON->stdout, human table->stderr
  # A weights bot named `Blitz` opts into PERSONA_SIGNATURES.Blitz → a PASS/FAIL verdict vs the control,
  # then the gated signatures are Holm-adjusted as one family (report.holm + the CONFIRMED verdicts).
  # --melee (§3.5 persona×persona) is NOT yet implemented — Phase 2b.
```

Above is a 7-seat field (6 opponents incl. the reference + 1 profiled seat). The reference **must** be
one of `--opponents` or the CLI exits with an error.

The **control is always profiled** with identical run/game/rotation config (auto-injected if not in
`--bots`); assert `controlRuns.length === personaRuns.length` before `pairedDelta`.

The §10.5 profile-pairing separation matrix (NOT melee) ships as its own CLI over saved reports:

```
node scripts/behavior-separation.mjs profile.json [more.json ...] \
  [--bots A,B,...]        # restrict the matrix to a subset of the profiled bots
  [--mde kills:0.5]       # override an axis MDE (LOUDLY labeled a registered-protocol deviation);
                          #   an explicit kills:X disables the §10.3 relative bar
  [--require-separated]   # exit 2 unless every shipped-roster pair separates on >= 1 registered
                          #   axis (§10.5); exit 1 if the gate has < 2 roster bots to gate
  [--shipped A,B,...]     # name the shipped roster explicitly (default: PERSONA_SIGNATURES names
                          #   + Conqueror); hard-fails if a named roster bot is absent
  [--allow-sha-drift]     # downgrade the cross-report git-SHA hard-fail to a warning
  [--json]                # JSON->stdout, matrix + per-pair detail->stderr
```

The Wave-1 launch pre-flight (probe path + negative controls 1–2, §3.9) is its own CLI:

```
node scripts/behavior-preflight.mjs \
  (--weights eval-<step>.weights.js | --bot <builtin>) \  # the base: a #97 checkpoint (loader-checked) or a built-in
  [--fixture <path>]      # override the sibling parity fixture (only with --weights)
  [--opponents A,B,...]   # the A/A field (default = behavior:profile's default opponents)
  [--runs 8] [--games 20] # A/A sweep size per arm (both arms share seeds)
  [--divisor 3]           # the registered MDE/3 floor divisor
  [--mde axis:val,...]    # override a signature-axis floor (LOUDLY labeled non-registered)
  [--curve strength.jsonl] # NC2: surface ppo:curve's recorded test-retest spread if present
  [--no-quarantine] [--json]
  # exit 0 = CLEAR (per-axis CERTIFIED/INCONCLUSIVE); 1 = usage; 2 = HALT (probe-path failure,
  # fixture-less-guard breach, or a BIASED signature axis — the base differs from itself past the floor).
```

### Sweep execution (per profiled bot, fixed field)

1. Field = `rotatedField([bot, ...opponents], r)` (`ppo-gate-core.mjs:127-132`) — the profiled bot is
   field[0] and rotation `r` seats it at `r`; the reference is one of `--opponents`. The CLI's own
   validation enforces the reference-in-field + name-collision invariants up front (the `buildGateField`
   guardrails at `:103-112` are the equivalent for `ppo:gate`).
2. `STRIDE = Math.max(1_000_000, games*1000)` (`arena-sweep.mjs:45`); run `r` uses seeds
   `r*STRIDE+1 … +games`, each replayed through all N seat rotations (the `ppo-gate.mjs` seat-fair
   architecture).
3. Build a fresh capture for the profiled seat. The runner supplies the number of attacks
   on each turn, so a sweep needs neither history copies nor a full observation per action.

   ```js
   const { capture, onTurn } = makeCapture(pi);
   const result = runMatch({ bots, seed, onTurn, recordHistory: false });
   ```

4. Extract the game with `profileGameFromCapture(result, pi, capture)` and quarantine failures per §3.7.
5. Reduce the block to per-run scalars and push to `perRun[bot][axis]`.

## 5. Reused utilities

[runMatch](../../src/arena/matchRunner.js) provides seat statistics, placement and turn boundaries.
[behavior-sweep.mjs](../../scripts/lib/behavior-sweep.mjs) rotates the field and collects games.
[behavior-core.mjs](../../scripts/lib/behavior-core.mjs) computes profiles, paired comparisons
and persona gates. The [gate core](../../scripts/lib/ppo-gate-core.mjs) shares the rotation and
paired-difference calculations with the strength harness.

## 6. Turn callback

`onTurn(turnCount, state, actingPlayerId, attacksThisTurn)` runs after each turn, including a
winning attack with no STOP. A zero count means a pass. Attribute a newly eliminated opponent
to the actor by comparing the live player list with the previous turn. Store only scalar samples
and the previous elimination flags. Callers that need full observations can still request `onStep`.

## 7. Output format

`--json` → stdout (machine), human table → stderr. Shape below is the **full Phase-2 target**
(abbreviated); the **shipped JSON** (as of 2026-07-05) carries the `AXES` metrics, per-axis
`vsControl` (each `{ delta, ci, lo, hi, se, verdict, n }` — `se` is the paired stderr feeding the
§3.3 t statistic), a per-bot `signature` block when a `PERSONA_SIGNATURES` name is gated
(`{ persona, pass, rule, p, axes[] }`, per-axis `p` included), the top-level **`holm`** block
(`{ alpha, familySize, results[] }`, per-result
`{ persona, p, pAdj, threshold, rank, holmReject, unadjustedPass, confirmatoryPass }`; `null` when
nothing is gated), `config.quarantine.ratePerBot`, a per-bot `liveRuns` count, per-bot **`perRun`**
(the raw per-run axis scalars `behavior:separation` pairs — one `Record<axis, number|null>` per
run), per-bot `weightsPath` (null for built-ins), and `config.generatedAt`/`config.gitSha`
provenance (what the separation script's cross-report drift check reads). It does **not** yet emit
`territoryCurve`, `territoryAuc`, `borderExposure`, `placementHist`, or the `separationMatrix`
block (the §10.5 pairwise matrix ships as `behavior:separation`'s OWN output: `{ config, pairs[],
requireSeparated }`, per-pair `{ a, b, separated, comparable, onAxes[], axes[], descriptive[] }` —
see the §3.5 as-built note). (`winPctVsRef` ships as the `winPct` axis.) The launch pre-flight
(`behavior:preflight`, §3.9) has its OWN `--json` shape: `{ config, probePreflight, nc1, nc1Sample,
nc2, halt, reasons }`, where `probePreflight` = `{ loaded, parity, params, fixturelessGuard }` (null
for `--bot`), `nc1` = `signatureNoiseFloor`'s `{ pass, certified, divisor, alpha, axes[], biased[],
inconclusive[], noData[] }` (per-axis `{ axis, delta, ci, lo, hi, n, tol, verdict }`; `verdict` ∈
CERTIFIED / BIASED / INCONCLUSIVE / NO DATA; BIASED halts with which-axis detail), and `nc1Sample` =
`summarizeAaSample`'s per-arm live-run/quarantine counts + `{ insufficient, zeroNoise }` (insufficient
⇒ the A/A could not run ⇒ HALT; `zeroNoise === false` ⇒ the same-seed arms diverged ⇒ reintroduced
entropy ⇒ HALT per [D-34]; `zeroNoise === true` is the expected post-#151 state — determinism
certified).

```jsonc
{
  "config": {
    "runs": 20,
    "games": 150,
    "stride": 1000000,
    "reference": "Lookahead",
    "control": "Conqueror",
    "opponents": ["Default", "..."],
    "fieldSize": 7,
    "trainingFieldAsserted": true,
    "quarantine": { "on": true, "ratePerBot": { "Blitz": 0.004 } },
    "mde": { "aggression": 1.0, "kills": 0.5, "turnsToWin": 0.15 },
  },
  "bots": [
    {
      "name": "Blitz",
      "metrics": {
        "aggression": { "mean": 4.8, "ci": 0.3 },
        "turnsToWin": { "mean": 22.4, "ci": 1.9, "n": 142 }, // null mean if n==0
        "kills": { "mean": 1.7, "ci": 0.2 },
        "avgDiceReserve": { "mean": 9.1, "ci": 0.6 },
        "dicePerTerritory": { "mean": 1.3, "ci": 0.1 },
        "captureEfficiency": { "mean": 0.71, "ci": 0.03 },
        "zeroAttackTurnFrac": { "mean": 0.06, "ci": 0.02 },
        "borderExposure": { "mean": 0.55, "ci": 0.03 },
        "largestGroup": { "mean": 11.0, "ci": 0.7 },
        "survivalTurn": { "mean": 38.0, "ci": 2.4 },
        "winPctVsRef": { "mean": 41.0, "ci": 3.2 },
        "avgPlacement": { "mean": 2.6, "ci": 0.1 },
        "placementHist": { "1": 0.41, "2": 0.18 },
        "territoryCurve": { "turns": [0, 1, 2], "mean": [7.0, 8.1, 9.4], "ci": [0.0, 0.4, 0.6] },
        "territoryAuc": { "mean": 412.0, "ci": 18.0 },
      },
      "vsControl": {
        // paired Δ (persona − Conqueror), §3.4 aligned
        "aggression": { "delta": 2.1, "ci": 0.4, "lo": 1.7, "hi": 2.5, "verdict": "HIGHER" },
        "turnsToWin": {
          "delta": -9.8,
          "ci": 2.0,
          "lo": -11.8,
          "hi": -7.8,
          "verdict": "LOWER",
          "n": 138,
        },
        "signature": {
          "axes": ["aggression", "turnsToWin"],
          "rule": "AND",
          "mdeMet": true,
          "holmAdjusted": true, // as built, Holm lives in the top-level `holm` block instead — see below
          "signaturePass": true,
        },
      },
    },
  ],
  "separationMatrix": {
    /* §3.5 melee mode, optional */
  },
}
```

> **As-built divergence (2026-07-05):** the Holm result deliberately ships as a **top-level
> `report.holm` block** (`{ alpha, familySize, results[] }` with per-persona `confirmatoryPass`),
> not the `vsControl.signature.holmAdjusted` boolean sketched above — the step-down is a property
> of the FAMILY (ranks/thresholds depend on every member's p), so nesting it per-bot would hide
> the joint structure. The shipped per-bot `signature` block is `{ persona, pass, rule, p, axes[] }`.

CSV (optional `--csv <dir>`): `summary.csv`, `territory.csv` (tidy long form for plotting),
`vs_control.csv`, `separation.csv`. Console table prints the headline axes + the per-persona signature
verdict, then the Holm confirmatory-family block (m, per-persona p/pAdj/rank/threshold, CONFIRMED).

---

## 8. Persona signatures (aspirational — Phase 2)

One **pre-registered** confirmatory hypothesis per persona (§3.3); everything else is descriptive.

| Persona      | Reward              | Pre-registered signature vs Conqueror                           | Rule   |
| ------------ | ------------------- | --------------------------------------------------------------- | ------ |
| Conqueror    | win (control)       | — baseline                                                      | —      |
| Blitz/Tempo  | low γ / fast        | aggression **HIGHER** AND turns-to-win **LOWER**                | AND    |
| Expansionist | dense net-territory | territory AUC (n) **HIGHER**                                    | single |
| Predator     | elimination bounty  | kills/game **HIGHER**                                           | single |
| Survivor     | placement reward    | avg placement **LOWER/better** (survivalTurn HIGHER as support) | single |

Turtle-detection axes (g–l) are the descriptive backbone: they're how we'd _show_ that Blitz stopped
hoarding (avgDiceReserve LOWER, zeroAttackTurnFrac LOWER) relative to the Conqueror turtle observed in
play — even though aggression+tempo is Blitz's confirmatory signature.

---

## 9. Integration

- **npm:** `"behavior:profile": "node scripts/behavior-profile.mjs"`. Optional preset
  `"behavior:personas"` wiring the 5 personas + Conqueror control + Lookahead reference.
- **vs `arena:sweep`:** shares STRIDE/seed-block/`meanCi`; adds behavioral axes + paired control.
- **vs `ppo:gate`:** complementary — `ppo:gate` = _"stronger?"_ (paired Δwin% vs Lookahead),
  `behavior:profile` = _"different?"_ (paired Δ on behavioral axes vs Conqueror), reusing the very same
  `pairedDelta`/`classifyGate`. Pipeline: train personas → (optional) `ppo:gate` for strength →
  `behavior:profile` for distinct style. A persona "ships as a persona" when its family verdict is
  **CONFIRMED** (`holmSignatures` `confirmatoryPass` = the §3.2 MDE+significance gate AND the §3.3 Holm
  rejection) — strength is _not_ required of a personality bot (PERSONAS §9 open question).

---

## 10. Test plan

Scoped runs only (`npx vitest run tests/behaviorCore.test.js`), never the full suite from a subagent
(CLAUDE.md). Node env — no DOM.

**Unit (`behavior-core.mjs`, deterministic, no arena):**

1. `profileGameFromCapture` on a hand-built `MatchResult` + capture: correct
   `aggression = attacks/activeTurns` **including the victory-turn correction**; `turnsToWin` only on
   wins (`null` otherwise); placement from `botStats`; dice/efficiency/zero-turn/border/largest-group.
2. **Kill attribution:** synthetic 3-player game where X delivers Y's last-territory capture →
   `kills(X)===1`, others 0; a capture that does _not_ zero the defender → no kill. Test **both** the §6
   `onTurn`-actor path and the replay path agree.
3. `aggregateRuns` ≡ `meanCi`; `aggregateCurves` aligns/pads variable-length curves; `territoryAuc`
   reduction correct.
4. `compareToControl`: crafted per-run arrays → exact `pairedDelta` + verdicts; **`signaturePass` true
   only when |Δ| ≥ MDE AND CI excludes 0 in the expected direction** (assert it is FALSE for a
   significant-but-sub-MDE Δ); Holm adjustment across the registered family _(built + tested
   2026-07-05: scipy-pinned `tSf`/one-sided p, the worked step-down example, family m = the
   `PERSONA_SIGNATURES` count with `--holm-family` growth-only override, the CONFIRMED
   composition — see §3.3 as-built)_.
5. **Null-run policy:** a `null` turns-to-win run on either side drops index `i` from both, preserving
   alignment; `pairedDelta` never sees mismatched lengths.
6. Edge cases: never-wins (`turnsToWin {n:0, mean:null}`), 0 kills, quarantined game excluded,
   single-win block.

**Integration smoke (`behavior-profile.mjs`):**

7. Two built-ins, `--runs 2 --games 5`, fixed seeds → JSON parses, all axes present, paired arrays
   length === runs, no `NaN`/unexpected `null`.
8. **Determinism:** identical args twice → byte-identical JSON (requires argmax inference, §3.6).
9. **Zero-cost guard:** `runMatch` with no `onStep`/`onTurn` builds zero steps (spy on `buildStep` /
   assert `stepHandler` undefined) — protects the "callbacks off ⇒ free" invariant for arena/gate.
10. **Discrimination sanity (Phase 1 acceptance):** profiling two deliberately different built-ins
    (`Defensive` vs `Strategist`) yields ≥1 axis with non-overlapping paired-Δ CI _exceeding MDE_ —
    proves the harness can actually detect a style difference before any persona exists.

_Wave-0 item 3 (2026-07-05) added: `killsPairMde`/`separationPair`/`assertPairableReports` unit
coverage (the §10.3 relative bar incl. the uncalibrated fail-closed path, MDE-vs-significance
independence both ways, every config-mismatch key) plus a `behavior:separation` CLI suite —
synthetic-report validation/exit-code paths (cheap: the input is a JSON file, no games) and one
live profile→separation end-to-end._

_Wave-0 item 5 (2026-07-05) added: `signatureNoiseFloor` unit coverage (each verdict — CERTIFIED /
BIASED-halts / INCONCLUSIVE-doesn't / NO-DATA-doesn't, the divisor, the missing-MDE throw, an
override flipping CERTIFIED→BIASED, the zero-SE degeneracy guard at n=4 vs. its evidence accruing at
n=8, and the Holm family correction — a marginal axis that BIASes alone stays INCONCLUSIVE in the
5-axis family); a mock-`runMatch` `behavior-sweep` suite (the exact seed schedule,
identical-across-calls for the shared-seed A/A, the rotation→seat wiring (`pi = rot`), the quarantine
tally); and a `behavior:preflight` CLI suite — usage exits (incl. the `--games` NaN / `< 1` guards),
the #97 loader positive + fixture-less HALT (a synthetic `*.weights.js`
re-exporting the real BC policy), the deterministic huge-MDE CLEAR path, and a live-A/A smoke test
(deterministic invariants only — NOT `pass`, which is a stochastic Holm-controlled draw). The exit-2
halt is covered deterministically by the probe-failure case, not the live A/A, precisely because a
true-null A/A's HALT is probabilistic (Holm-controlled ≤ α), not guaranteed._

---

## 11. Open decisions for Ivan

Most review findings are settled above. These are the genuine judgment calls:

1. **Pairing mode (§3.5):** ship the fixed-standard-field design (clean signatures, honest seed-level
   pairing) as primary — agreed? And is the co-seated "melee" persona×persona matrix worth building in
   v1, or defer it?
2. **MDE values (§3.2):** the per-axis "behaviorally meaningful" thresholds are a product call, not a
   code one. Placeholders are in §3.2; we calibrate against a pilot once a persona exists — but the
   _direction_ (e.g. "1 extra attack/turn is meaningful, 0.1 isn't") is yours.
3. **~~§6 engine one-liner~~ — RESOLVED:** adopted and shipped in this PR (`onTurn` now passes
   `actingPlayerId`); the bias + kill attribution are handled live, no replay pass needed.
4. **Budget:** runs vs games split is driven by the pilot's between-run SD (§3.1). No fixed number until
   then — flagging so 20×150 isn't mistaken for a decision.
