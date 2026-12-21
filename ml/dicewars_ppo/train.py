"""Train a masked PPO actor against the DiceWars Node environment.

    python -m dicewars_ppo.train --checkpoint checkpoints/bc_model.pt \
        --timesteps 1000000 --n-envs 8 --lr 2.5e-4 --ent-coef 0.01 \
        --snapshot-dir checkpoints/league --log-dir runs/ppo-long --out checkpoints/ppo.pt

Each worker runs its own env-server. Start workers before constructing
MaskablePPO, which can initialize CUDA. Use forkserver or spawn to avoid
forking a multithreaded training parent (D-26).

Training warm-starts the actor by default. --from-scratch loads only the
architecture. Set --state-dir for automatic recovery. A valid latest.json
restores policy, optimizer, step and RNG. An unreadable pointer halts the
launcher so a restart cannot overwrite recoverable checkpoints. --timesteps
caps the whole run across restarts. The Node league persists independently
in --league-state-dir.
"""

from __future__ import annotations

import argparse
import importlib.util
import sys
from pathlib import Path

from stable_baselines3.common.callbacks import CallbackList
from stable_baselines3.common.logger import (
    CSVOutputFormat,
    HumanOutputFormat,
    Logger,
    TensorBoardOutputFormat,
)
from stable_baselines3.common.vec_env import SubprocVecEnv, VecMonitor

from . import _train_common
from .eval_checkpoint_callback import EvalCheckpointCallback
from .resume import (
    RESUME_ACTION_HALT,
    RESUME_ACTION_RESUME,
    ResumeCheckpointCallback,
    ResumeCheckpointError,
    classify_latest_pointer,
    describe_pointer_rejection,
    load_resume_checkpoint,
    resume_action,
)
from .train_tracer import build_model, load_actor, save_actor, snapshot_publisher

# Keep the launcher's halt code importable through the training driver.
EXIT_POINTER_REJECTED = _train_common.EXIT_POINTER_REJECTED


def build_parser() -> argparse.ArgumentParser:
    """The training CLI — the shared ``_train_common`` surface plus this driver's own flags.

    Overrides two defaults vs the tracer: ``--out`` (a distinct file so a bare run can't clobber
    a tracer checkpoint) and the ``--lr``/``--ent-coef`` sentinel (``None``) that lets
    ``resolve_from_scratch`` relax them per mode while an explicit value always sticks. The
    tracer never touches ``set_defaults``/these flags, so its parser is byte-identical.
    """
    p = _train_common.build_parser(__doc__)
    p.set_defaults(out="checkpoints/ppo.pt", lr=None, ent_coef=None)
    p.add_argument(
        "--from-scratch",
        action="store_true",
        help="Skip the BC warm-start: train the actor from a fresh init (the [D-19] control). "
        "Still loads --checkpoint for the architecture; mutually exclusive with --freeze-trunk; "
        "relaxes --lr/--ent-coef when those are not given explicitly.",
    )
    p.add_argument(
        "--log-dir",
        default=None,
        help="Directory for the flat progress.csv + TensorBoard event files. Unset ⇒ stdout only.",
    )
    p.add_argument(
        "--no-tensorboard",
        action="store_true",
        help="With --log-dir set, write only the CSV sink (skip TensorBoard event files).",
    )
    p.add_argument(
        "--start-method",
        default="forkserver",
        choices=("forkserver", "spawn", "fork"),
        help="SubprocVecEnv worker start method (CUDA inits at MaskablePPO construction, AFTER the "
        "envs fork — [D-26] Q4). forkserver is the safe default; spawn is the portable fallback.",
    )
    p.add_argument(
        "--state-dir",
        default=None,
        help="Directory for the Python resume checkpoint (SB3 zip + RNG sidecar + latest.json). "
        "Unset ⇒ no checkpointing/resume. Independent of --league-state-dir ([D-26] Q3).",
    )
    p.add_argument(
        "--checkpoint-every",
        type=int,
        default=50_000,
        help="Resume-checkpoint cadence in total env steps (only with --state-dir). Defaults to "
        "50000 (the same default as --snapshot-every, but NOT dynamically coupled to it — set this "
        "explicitly if you change --snapshot-every and want checkpoints to follow).",
    )
    # Strength scoring needs every fixture, independent of league garbage collection.
    p.add_argument(
        "--eval-dir",
        default=None,
        help="Directory for the durable per-checkpoint eval stream (eval-<step>.weights.js + "
        ".fixture.json + .pt + index.jsonl). Unset ⇒ no eval producer. Non-GC'd; independent of "
        "--snapshot-dir and --state-dir.",
    )
    p.add_argument(
        "--eval-every",
        type=int,
        default=1_000_000,
        help="Eval-checkpoint cadence in total env steps (only with --eval-dir). Defaults to "
        "1000000 (1M) — coarse enough that ~20 points over a 20M run cost negligible in-loop time, "
        "fine enough to see a plateau/regression.",
    )
    p.add_argument(
        "--reward-mode",
        choices=_train_common.REWARD_MODES,
        default="win",
        help="Terminal reward objective: 'win' = sparse terminal-win ([D-19] default, Conqueror); "
        "'placement' = scaled finishing rank in [0,1] (Survivor). Reads wire fields already "
        "present — no ENCODING_VERSION bump.",
    )
    p.add_argument(
        "--terminal-speed-bonus",
        type=float,
        default=0.0,
        help="Blitz's optional secondary lever: scale a WIN by how fast it came — "
        "reward *= 1 + b*clip(1 - turns/speed_ref, 0, 1). Default 0 = off (byte-identical). "
        "Multiplicative + win-gated (a per-step time penalty would let the bot throw games). Lower "
        "--gamma FIRST; add this only if that isn't punchy enough.",
    )
    p.add_argument(
        "--speed-ref",
        type=int,
        default=None,
        help="Turn-count reference T_ref (player-turns) for --terminal-speed-bonus; REQUIRED when "
        "that is > 0. A win at turns >= T_ref earns no speed bonus; calibrate from the Conqueror "
        "control's mean turns-to-win.",
    )
    # Either dense coefficient enables the extended wire header (PERSONAS.md §8).
    p.add_argument(
        "--territory-reward-coef",
        type=float,
        default=0.0,
        help="Expansionist (bite G): dense reward = coef × NET learner-territory change per step. "
        "> 0 ⇒ shaped frames (env-server --reward-shaping). Default 0 = off (unshaped wire).",
    )
    p.add_argument(
        "--elim-bounty",
        type=float,
        default=0.0,
        help="Predator (bite G): dense reward += bounty × players the learner eliminated per step "
        "(incl. the game-ending kill). > 0 ⇒ shaped frames. Keep small vs the terminal win "
        "(PERSONAS §6) so the bot won't take losing fights for a kill. Default 0 = off.",
    )
    p.add_argument(
        "--shaping-clip",
        type=float,
        default=None,
        help="Optional per-step cap on the dense shaping magnitude → [-clip, +clip] (PERSONAS §6 "
        "'cap per-turn'); bounds the variance of a big swing (e.g. the territory wipe at the "
        "learner's elimination). Unset = unbounded.",
    )
    return p


def _validate(args: argparse.Namespace) -> None:
    _train_common._validate_args(args)
    _train_common.resolve_from_scratch(args)
    # A renamed persona flag must never silently select the tracer's sparse-win default.
    for field in _train_common.REWARD_DEFAULTS:
        if not hasattr(args, field):
            raise SystemExit(f"internal: train.py arg '{field}' missing — flag/getattr key drift?")
    _train_common.validate_reward_args(args)
    if args.checkpoint_every <= 0:
        raise SystemExit(f"--checkpoint-every must be > 0 (got {args.checkpoint_every}).")
    if args.eval_every <= 0:
        raise SystemExit(f"--eval-every must be > 0 (got {args.eval_every}).")
    if args.eval_dir is not None:
        # Absolutize so the resume disk-scan hits the same dir regardless of cwd (the callback
        # rebuilds its index from eval_dir on _on_training_start). Do NOT mkdir — the callback does.
        args.eval_dir = str(Path(args.eval_dir).resolve())
    if args.freeze_trunk and args.state_dir is not None:
        # Reject EAGERLY (not only at resume time): MaskablePPO.load does not restore the build-time
        # requires_grad freeze, so a resumed --freeze-trunk run would train the trunk it should
        # freeze. If we let the run START, every checkpoint it writes is un-resumable and the user
        # only finds out after the first crash. So fail at launch. (train() keeps a backstop guard.)
        raise SystemExit(
            "--freeze-trunk + --state-dir (resume) is unsupported: load does not restore the "
            "build-time trunk freeze, so the run could never resume. Drop one of the two flags."
        )
    if args.state_dir is not None:
        # Absolutize so resume detection (parent) and the callback agree on the path regardless of
        # cwd. Do NOT mkdir here — save_resume_checkpoint creates it, and a missing dir reads as
        # "no resume point" (fresh), which is correct.
        args.state_dir = str(Path(args.state_dir).resolve())


def _tensorboard_available() -> bool:
    """Is the ``tensorboard`` package importable? (SB3's TB sink hard-imports it — see below.)"""
    return importlib.util.find_spec("tensorboard") is not None


def _make_logger(args: argparse.Namespace, resumed_step: int = 0):
    """Return the configured SB3 logger and actual sinks, if enabled.

    CSVOutputFormat truncates on open, so use one file per restored step.
    A second crash before the next checkpoint may still replace that step's
    CSV. TensorBoard merges resume sessions by num_timesteps. Fall back to
    CSV with a warning if the optional TensorBoard import would fail.
    """
    if args.log_dir is None:
        return None, []
    log_dir = Path(args.log_dir)
    log_dir.mkdir(parents=True, exist_ok=True)
    sinks = ["stdout", "csv"]
    csv_path = log_dir / f"progress-{int(resumed_step):09d}.csv"
    output_formats = [HumanOutputFormat(sys.stdout), CSVOutputFormat(str(csv_path))]
    if not args.no_tensorboard:
        if _tensorboard_available():
            output_formats.append(TensorBoardOutputFormat(str(log_dir)))
            sinks.append("tensorboard")
        else:
            print(
                "WARNING: --log-dir set but the `tensorboard` package is not installed; writing "
                "CSV only. Install the [rl] extra for TensorBoard, or pass --no-tensorboard.",
                file=sys.stderr,
            )
    return Logger(folder=str(log_dir), output_formats=output_formats), sinks


def train(args: argparse.Namespace) -> Path:
    cfg, ckpt = load_actor(args.checkpoint)
    # Only an absent pointer starts a new run. A damaged one halts the unattended
    # launcher before it spawns workers or overwrites a recoverable checkpoint.
    resuming = False
    if args.state_dir:
        reason = classify_latest_pointer(args.state_dir)
        action = resume_action(reason)
        if action == RESUME_ACTION_RESUME:
            resuming = True
        elif action == RESUME_ACTION_HALT:
            print(
                f"FATAL: {args.state_dir}: {describe_pointer_rejection(reason)} "
                "Refusing to silently restart from step 0 (it would re-burn the full --timesteps "
                "budget under auto-restart). Resolve the pointer per the message above, or point "
                "--state-dir at a fresh directory to start over.",
                file=sys.stderr,
            )
            raise SystemExit(EXIT_POINTER_REJECTED)
        # else RESUME_ACTION_FRESH: ABSENT pointer ⇒ a clean fresh run (resuming stays False)
    if resuming and args.freeze_trunk:
        # MaskablePPO.load restores weights+optimizer but NOT the build-time requires_grad freeze
        # (it lives in build_model, which resume SKIPS), so a resumed --freeze-trunk run would
        # silently train the trunk it was meant to freeze. Reject rather than change the regime.
        raise SystemExit(
            "--freeze-trunk + resume is unsupported: MaskablePPO.load does not restore the "
            "build-time requires_grad freeze, so a resumed run would silently train the trunk. "
            "Re-run without --freeze-trunk, or from a fresh --state-dir."
        )

    mode = "resume" if resuming else ("from-scratch" if args.from_scratch else "warm-start")
    print(
        f"train config: mode={mode} n_envs={args.n_envs} start_method={args.start_method} "
        f"opponents=[{args.opponents}] timesteps={args.timesteps} n_steps={args.n_steps} "
        f"lr={args.lr} ent_coef={args.ent_coef} gamma={args.gamma}"
    )

    callbacks = []
    snapshot = snapshot_publisher(args, pool_cap=args.snapshot_pool_cap)
    if snapshot is not None:
        callbacks.append(snapshot)

    # Workers must start before CUDA. VecMonitor collects episode statistics in the parent.
    venv = SubprocVecEnv(
        [_train_common._make_env_thunk(cfg, args, i) for i in range(args.n_envs)],
        start_method=args.start_method,
    )
    venv = VecMonitor(venv)

    # Reap every worker and its Node child even if loading or model construction fails.
    try:
        if resuming:
            # Restore the step before callbacks scan disk. Rebuilding would reset the actor.
            try:
                model = load_resume_checkpoint(args.state_dir, venv, args.device)
            except (ResumeCheckpointError, FileNotFoundError) as err:
                # This includes files vanishing after classification. Retrying could
                # interpret a missing latest.json as permission to start from scratch.
                print(f"FATAL: {err}", file=sys.stderr)
                raise SystemExit(EXIT_POINTER_REJECTED) from err
            print(f"resumed from {args.state_dir} at num_timesteps={model.num_timesteps}")
        else:
            model, venv = build_model(cfg, ckpt, args, venv=venv)

        if args.state_dir:
            callbacks.append(ResumeCheckpointCallback(args.state_dir, args.checkpoint_every))
            print(f"resume checkpointer: every {args.checkpoint_every} steps → {args.state_dir}")
        if args.eval_dir:
            callbacks.append(
                EvalCheckpointCallback(args.eval_dir, args.eval_every, teacher="ppo-eval")
            )
            print(f"eval-checkpoint producer: every {args.eval_every} steps → {args.eval_dir}")
        learn_callback = (
            CallbackList(callbacks) if len(callbacks) > 1 else (callbacks[0] if callbacks else None)
        )

        logger, sinks = _make_logger(args, resumed_step=int(model.num_timesteps))
        if logger is not None:
            model.set_logger(logger)  # must precede learn()
            print(f"logging: {' + '.join(sinks)} → {args.log_dir}")

        remaining = (
            _train_common._remaining_timesteps(args.timesteps, model.num_timesteps)
            if resuming
            else args.timesteps
        )
        if resuming and remaining == 0:
            print(
                f"resume: budget already met (num_timesteps={model.num_timesteps} >= "
                f"--timesteps={args.timesteps}); skipping learn(), re-exporting."
            )
        else:
            model.learn(
                total_timesteps=remaining,
                reset_num_timesteps=not resuming,
                progress_bar=False,
                callback=learn_callback,
            )
    finally:
        # A dead worker can raise EOFError here. Preserve the original training traceback.
        try:
            venv.close()
        except Exception as close_exc:
            print(f"WARNING: venv.close() failed during teardown: {close_exc!r}", file=sys.stderr)

    # Relaunch flags describe this invocation. On resume, SB3 restores the optimizer
    # and hyperparameters from disk even if the new command specifies other values.
    return save_actor(
        model.policy,
        cfg,
        args,
        teacher="ppo",
        ppo_ent_coef=float(args.ent_coef),
        ppo_gamma=float(args.gamma),
        from_scratch=bool(args.from_scratch),
        warm_started_from=None if args.from_scratch else str(args.checkpoint),
        **_train_common.reward_options(args),
    )


def main() -> None:
    # Line-buffer stdout/stderr so progress AND a fatal traceback flush immediately even when
    # redirected to a file (block buffering otherwise swallows the final traceback on a crash).
    sys.stdout.reconfigure(line_buffering=True)
    sys.stderr.reconfigure(line_buffering=True)
    args = build_parser().parse_args()
    _validate(args)
    train(args)


if __name__ == "__main__":
    main()
