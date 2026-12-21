"""Shared argparse and environment factories for both PPO drivers.

Keep this module torch-free. A SubprocVecEnv worker unpickles the environment
factory and its closure (D-26). Importing ModelConfig here or capturing it in
the closure would pull in the learner stack. The worker may still load torch
through the training entry point.
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path
from typing import TYPE_CHECKING

from .env import REWARD_MODES, DiceWarsEnv

if TYPE_CHECKING:  # annotation-only; never imported at runtime (keeps this module torch-free)
    from dicewars_bc.model import ModelConfig

# The Node league cycles these seeded opponents to fill every open seat (D-15).
DEFAULT_OPPONENTS = "ai_lookahead,ai_strategist,ai_expectimax,ai_bc,ai_defensive"

# scripts/shodan/ppo-train.sh halts on this code. Every other failure is retried.
EXIT_POINTER_REJECTED = 3

# The tracer omits the persona flags. For that path keep the original sparse-win
# objective and base frame. Only dense coefficients require a shaped wire header.
REWARD_DEFAULTS = {
    "reward_mode": "win",
    "terminal_speed_bonus": 0.0,
    "speed_ref": None,
    "territory_reward_coef": 0.0,
    "elim_bounty": 0.0,
    "shaping_clip": None,
}


def reward_options(args: argparse.Namespace) -> dict:
    """Use the same objective for preflight, worker construction and checkpoint provenance."""
    return {name: getattr(args, name, default) for name, default in REWARD_DEFAULTS.items()}


def _make_env_thunk(cfg: ModelConfig, args: argparse.Namespace, env_index: int):
    """A zero-arg env factory for ``DummyVecEnv``/``SubprocVecEnv`` — each launches an env-server.

    The env's ``player_count`` MUST equal the BC config's (the players-tensor height the
    obs frame carries; ``_check_dims`` rejects a mismatch), so it's taken from ``cfg``,
    not a free flag. Each env gets a disjoint ``seed_base`` block so parallel envs don't
    replay identical episodes — and, because each Node worker keys its persistence files
    on ``seedBase`` (``league-state-<seedBase>.json``), the same offset also keeps those
    per-worker files distinct under ``SubprocVecEnv``.
    """

    # Capture only the dimensions. Capturing cfg would import torch in the child.
    max_areas = cfg.max_areas
    player_count = cfg.player_count

    # All vec-env servers poll the SAME producer manifest, so they share one snapshot pool ([D-22]).
    # `snapshot_dir` is resolved absolute in _validate_args so producer (this process) and consumers
    # (the Node servers, cwd=repo-root) agree on the path regardless of cwd.
    snapshot_manifest = (
        str(Path(args.snapshot_dir) / "manifest.json") if args.snapshot_dir else None
    )

    def _thunk() -> DiceWarsEnv:
        return DiceWarsEnv(
            max_areas=max_areas,
            player_count=player_count,
            **reward_options(args),
            server_kwargs={
                "opponents": args.opponents,
                "max_turns": args.max_turns,
                "learner_seat": args.learner_seat,
                "seed_base": args.seed_base + env_index * 1_000_000,
                "snapshot_manifest": snapshot_manifest,
                "snapshot_pool_cap": args.snapshot_pool_cap,
                "reserve_baselines": args.reserve_baselines,
                "pfsp_epsilon": args.pfsp_epsilon,
                "pfsp_k": args.pfsp_k,
                # League persistence (B6 / task E). Read off `args` (already captured) — no new
                # closure free-var, so the torch-free thunk stays primitive-only. The SAME
                # league_state_dir goes to every env_index: per-worker uniqueness is the Node-side
                # `league-state-<seedBase>.json` filename (the seed_base offset above).
                "snapshot_store": args.snapshot_store,
                "league_state_dir": args.league_state_dir,
                "league_dump_every": args.league_dump_every,
            },
        )

    return _thunk


def build_parser(description: str | None = None) -> argparse.ArgumentParser:
    """The argparse surface shared by both drivers.

    ``description`` is threaded so each caller's ``--help`` shows ITS module docstring
    (the tracer passes its ``__doc__``, ``train.py`` passes its own) — the parser body
    is identical otherwise. ``train.py`` extends the returned parser with its own flags
    (``--from-scratch`` / ``--log-dir`` / …) and overrides a few defaults via
    ``set_defaults``; the tracer uses it as-is, so its argv behavior is byte-identical to
    before the extraction.
    """
    p = argparse.ArgumentParser(
        description=description, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    p.add_argument(
        "--checkpoint",
        default="checkpoints/v2-base/bc_model.pt",
        help="BC checkpoint matching the current observation encoding.",
    )
    p.add_argument(
        "--out", default="checkpoints/ppo-tracer.pt", help="Repacked BC-format output .pt"
    )
    p.add_argument("--opponents", default=DEFAULT_OPPONENTS, help="CSV of fixed baseline bot ids")
    p.add_argument("--learner-seat", type=int, default=0, help="Seat the learner occupies")
    p.add_argument(
        "--n-envs", type=int, default=1, help="Parallel DummyVecEnv envs (1-2 for a tracer)"
    )
    # Budget — kept tiny: total_timesteps / (n_steps * n_envs) = number of PPO updates.
    p.add_argument(
        "--timesteps", type=int, default=2048, help="Total env steps (a handful of updates)"
    )
    p.add_argument(
        "--n-steps", type=int, default=512, help="Rollout length per env before each update"
    )
    p.add_argument(
        "--batch-size", type=int, default=128, help="Minibatch (must divide n_steps*n_envs)"
    )
    p.add_argument("--n-epochs", type=int, default=4, help="PPO epochs per rollout")
    # Low LR by default so a short run can't wreck the warm-started actor ([D-19] decision 1).
    p.add_argument(
        "--lr", type=float, default=1e-4, help="Learning rate (low; protects the warm start)"
    )
    p.add_argument(
        "--gamma", type=float, default=0.999, help="Discount (high: sparse terminal-win signal)"
    )
    p.add_argument("--gae-lambda", type=float, default=0.95)
    p.add_argument(
        "--ent-coef", type=float, default=0.0, help="Entropy bonus (0 keeps the warm start stable)"
    )
    p.add_argument("--vf-coef", type=float, default=0.5)
    p.add_argument(
        "--freeze-trunk",
        action="store_true",
        help="Freeze the BC trunk+edge_head (train the fresh critic only; actor unchanged).",
    )
    p.add_argument("--max-turns", type=int, default=500, help="Stalemate cap (→ Gym truncation)")
    p.add_argument("--seed", type=int, default=0, help="PPO/torch seed")
    p.add_argument("--seed-base", type=int, default=1, help="Env-server episode seed base")
    p.add_argument("--device", default="cpu", help="torch device (cpu is fine — the net is tiny)")
    # PFSP snapshots (B3 / [D-22]). --snapshot-dir off ⇒ fixed-field (task A) empty-pool mode.
    p.add_argument(
        "--snapshot-dir",
        default=None,
        help="Publish snapshots (weights + manifest.json) here for the league to hot-load; "
        "unset ⇒ fixed-field (no PFSP).",
    )
    p.add_argument(
        "--snapshot-every",
        type=int,
        default=50_000,
        help="Snapshot cadence in total env steps (only used with --snapshot-dir).",
    )
    p.add_argument(
        "--snapshot-pool-cap",
        type=int,
        default=40,
        help="Max snapshots the env-server league holds live (FIFO-by-step; forwarded).",
    )
    # PFSP sampler knobs (B4 / [D-23]). Only bite with --snapshot-dir (a non-empty pool); forwarded
    # to the env-server league's draw(). w(S) = max(eps, 1 - learnerWinRate(S)) ** k.
    p.add_argument(
        "--reserve-baselines",
        type=int,
        default=3,
        help="R baselines reserved per drawn field (turtle-equilibrium defense; distinct non-ai_bc "
        "ids, no-replacement). Only used with --snapshot-dir.",
    )
    p.add_argument(
        "--pfsp-epsilon",
        type=float,
        default=0.05,
        help="PFSP weight floor eps in (0, 1] for w(S)=max(eps,1-winRate)**k. Only used with "
        "--snapshot-dir.",
    )
    p.add_argument(
        "--pfsp-k",
        type=float,
        default=2.0,
        help="PFSP weight exponent k (>= 0) for w(S)=max(eps,1-winRate)**k. Only used with "
        "--snapshot-dir.",
    )
    # League persistence (B6 / task E, [D-26]). The Node env-server's resume half: each worker
    # checkpoints its PFSP pool + win-rate book. All default None so an unset value yields argv
    # byte-identical to B5 (EnvServerProcess.__init__ None-gates each league-persistence flag) — the
    # tracer's golden surface is unchanged. Forwarded to the env-server via _make_env_thunk's
    # server_kwargs.
    p.add_argument(
        "--snapshot-store",
        choices=("memory", "disk"),
        default=None,
        help="League win-rate backend: 'disk' = cross-worker store, 'memory' = per-worker "
        "(the env-server default). Needs a shared dir (--league-state-dir or --snapshot-dir) when "
        "'disk'. Unset ⇒ not forwarded (env-server default).",
    )
    p.add_argument(
        "--league-state-dir",
        default=None,
        help="Directory each Node worker dumps its league pool+book into "
        "(league-state-<seedBase>.json) — enables the league-side resume half ([D-26] Q3). Unset ⇒ "
        "league persistence off.",
    )
    p.add_argument(
        "--league-dump-every",
        type=int,
        default=None,
        help="Node worker league-state dump cadence in BOOKED episodes (only used with league "
        "persistence). Unset ⇒ the env-server default (50).",
    )
    return p


def _validate_args(args: argparse.Namespace) -> None:
    if args.batch_size <= 0:
        # Guard BEFORE the modulo below: batch_size==0 would raise a raw ZeroDivisionError, and
        # batch_size<0 would slip past the divisibility check (Python's modulo follows the divisor
        # sign, e.g. 512 % -4 == 0) — so bound it here as a clean SystemExit.
        raise SystemExit(f"--batch-size must be > 0 (got {args.batch_size}).")
    rollout = args.n_steps * args.n_envs
    if rollout % args.batch_size != 0:
        raise SystemExit(
            f"--batch-size {args.batch_size} must divide n_steps*n_envs = {rollout} "
            f"(n_steps={args.n_steps}, n_envs={args.n_envs})."
        )
    if args.n_envs < 1:
        raise SystemExit("--n-envs must be >= 1.")
    # An EXPLICIT bad learning rate / entropy coef is the costliest misconfig (lr==0 ⇒ a no-op run;
    # lr<0 ⇒ gradient ASCENT; ent<0 ⇒ malformed objective) yet the only one otherwise unguarded — so
    # bound it here with the rest. `is not None` keeps this order-independent w.r.t. train.py's None
    # sentinel: an omitted lr/ent is filled to a valid constant by resolve_from_scratch AFTER this
    # runs, while the tracer's numeric defaults pass through untouched.
    if args.lr is not None and args.lr <= 0:
        raise SystemExit(f"--lr must be > 0 (got {args.lr}).")
    if args.ent_coef is not None and args.ent_coef < 0:
        raise SystemExit(f"--ent-coef must be >= 0 (got {args.ent_coef}).")
    if not Path(args.checkpoint).is_file():
        raise SystemExit(f"--checkpoint not found: {args.checkpoint}")
    # PFSP knobs (B4): validate UNCONDITIONALLY. In fixed-field mode (no --snapshot-dir) these
    # knobs are NOT forwarded to the env-server — env_server.py only appends them on the snapshot
    # branch — so Node never sees or validates the Python-supplied value. That makes THIS check the
    # sole guard there; without it a bad value would be silently dropped (Node falls back to its own
    # defaults). The bounds mirror the Node makeLeague guards so the two layers stay consistent when
    # the knobs ARE forwarded; math.isfinite mirrors Number.isFinite so inf/nan fail here.
    if args.reserve_baselines < 0:
        raise SystemExit("--reserve-baselines must be >= 0.")
    if not 0.0 < args.pfsp_epsilon <= 1.0:
        raise SystemExit("--pfsp-epsilon must be in (0, 1].")
    if not math.isfinite(args.pfsp_k) or args.pfsp_k < 0:
        raise SystemExit("--pfsp-k must be a finite number >= 0.")
    if args.snapshot_dir is not None:
        if args.snapshot_every <= 0:
            raise SystemExit("--snapshot-every must be > 0 when --snapshot-dir is set.")
        if args.snapshot_pool_cap <= 0:
            raise SystemExit("--snapshot-pool-cap must be > 0.")
        # Absolutize so the producer (this process) and the Node consumers (cwd=repo-root)
        # resolve the same manifest path; create it now so env-servers can stat() it from ep 0.
        args.snapshot_dir = str(Path(args.snapshot_dir).resolve())
        Path(args.snapshot_dir).mkdir(parents=True, exist_ok=True)
    # League persistence (B6 / task E, [D-26]). Front-run the Node guards (resolveLeaguePersistence
    # + the dump-every guard, scripts/ppo-env-server.mjs) so a misconfig fails HERE at launch with a
    # clear message instead of as an opaque "exited before listening" env-server startup failure
    # after the worker spawns (Node throws BEFORE it prints PPO_ENV_SERVER LISTENING).
    if args.league_dump_every is not None and args.league_dump_every < 1:
        # Node validates this unconditionally (Number.isInteger || <1 throws); we just fail faster.
        raise SystemExit(
            f"--league-dump-every must be a positive integer (got {args.league_dump_every})."
        )
    if args.snapshot_store == "disk" and not (args.league_state_dir or args.snapshot_dir):
        # Node derives the disk dir from --league-state-dir, else the snapshot manifest's dir; with
        # neither, resolveLeaguePersistence throws at spawn (before LISTENING, so it surfaces as an
        # "exited before listening" startup failure). Like the dump-every guard above, Node ALSO
        # enforces this — we front-run both only to fail at launch with a clearer message.
        raise SystemExit(
            "--snapshot-store=disk needs a shared directory: pass --league-state-dir=<dir> "
            "or --snapshot-dir=<dir>."
        )
    if args.league_state_dir is not None:
        # Absolutize + create so this process and the Node consumers (cwd=repo-root) agree on the
        # path, mirroring the snapshot_dir handling above.
        args.league_state_dir = str(Path(args.league_state_dir).resolve())
        Path(args.league_state_dir).mkdir(parents=True, exist_ok=True)


def resolve_from_scratch(args: argparse.Namespace) -> None:
    """Relax the learning rate and entropy bonus only for a fresh random actor.

    None distinguishes omitted options from explicit values matching the tracer
    defaults. Freezing a random actor would train only the critic (D-26).
    """
    from_scratch = getattr(args, "from_scratch", False)
    if from_scratch and getattr(args, "freeze_trunk", False):
        raise SystemExit(
            "--from-scratch and --freeze-trunk are mutually exclusive: there is no warm-started "
            "trunk to freeze when training from scratch."
        )
    if getattr(args, "lr", None) is None:
        args.lr = 1e-3 if from_scratch else 1e-4
    if getattr(args, "ent_coef", None) is None:
        args.ent_coef = 0.01 if from_scratch else 0.0


def validate_reward_args(args: argparse.Namespace) -> None:
    """Reject invalid rewards before the parent spawns a pool of workers."""
    options = reward_options(args)
    reward_mode = options["reward_mode"]
    if reward_mode not in REWARD_MODES:
        raise SystemExit(f"--reward-mode must be one of {REWARD_MODES} (got {reward_mode!r}).")
    speed_bonus = options["terminal_speed_bonus"]
    speed_ref = options["speed_ref"]
    if speed_bonus < 0:
        raise SystemExit(f"--terminal-speed-bonus must be >= 0 (got {speed_bonus}).")
    if speed_bonus > 0 and not (speed_ref is not None and speed_ref > 0):
        raise SystemExit(
            "--speed-ref must be a positive integer when --terminal-speed-bonus > 0 "
            f"(got {speed_ref})."
        )
    territory_coef = options["territory_reward_coef"]
    elim_bounty = options["elim_bounty"]
    shaping_clip = options["shaping_clip"]
    if not (math.isfinite(territory_coef) and territory_coef >= 0):
        raise SystemExit(
            f"--territory-reward-coef must be a finite number >= 0 (got {territory_coef})."
        )
    if not (math.isfinite(elim_bounty) and elim_bounty >= 0):
        raise SystemExit(f"--elim-bounty must be a finite number >= 0 (got {elim_bounty}).")
    if shaping_clip is not None and not (math.isfinite(shaping_clip) and shaping_clip > 0):
        raise SystemExit(
            f"--shaping-clip must be a finite number > 0 when set (got {shaping_clip})."
        )


def _remaining_timesteps(total: int, num_timesteps: int) -> int:
    """SB3 adds the restored step back under reset_num_timesteps=False.

    Subtract it here to keep the budget absolute after every restart. A previous
    rollout may have crossed the target already, in which case only export remains.
    """
    return max(int(total) - int(num_timesteps), 0)
