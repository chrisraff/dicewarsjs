"""Run a small CPU PPO warm start over the Node env-server.

    python -m dicewars_ppo.train_tracer --checkpoint checkpoints/bc_model.pt

The default fixed opponent field and sparse win reward exercise the full
BC → MaskablePPO → BC export path. The low learning rate protects the
warm start. Use --freeze-trunk to train only the critic and confirm the
repacked actor stays byte-identical, or dicewars_ppo.train for longer
runs with parallel workers, reward shaping and resume support.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import torch
from sb3_contrib import MaskablePPO
from stable_baselines3.common.vec_env import DummyVecEnv

from dicewars_bc.model import EdgePolicyNet, ModelConfig

from . import _train_common
from ._train_common import _make_env_thunk, _validate_args
from .constants import ENCODING_VERSION
from .policy import (
    MaskableEdgePolicy,
    load_bc_checkpoint,
    repack_to_bc_checkpoint,
    warm_start_from_bc,
)
from .snapshot_callback import SnapshotCallback


def load_actor(path: str) -> tuple[ModelConfig, dict]:
    cfg, ckpt = load_bc_checkpoint(path)
    print(
        f"loaded BC checkpoint {path}: encoding_version=={ENCODING_VERSION}, "
        f"max_areas={cfg.max_areas} player_count={cfg.player_count} "
        f"context_hidden={cfg.context_hidden}"
    )
    return cfg, ckpt


def build_model(
    cfg: ModelConfig,
    ckpt: dict,
    args: argparse.Namespace,
    venv: DummyVecEnv | None = None,
) -> tuple[MaskablePPO, DummyVecEnv]:
    """Use the parallel driver's monitored workers or build sequential tracer envs.

    Both drivers start from the BC actor unless the parallel driver requests
    the from-scratch control. The scalar critic always starts fresh.
    """
    if venv is None:
        venv = DummyVecEnv([_make_env_thunk(cfg, args, i) for i in range(args.n_envs)])

    model = MaskablePPO(
        MaskableEdgePolicy,
        venv,
        learning_rate=args.lr,
        n_steps=args.n_steps,
        batch_size=args.batch_size,
        n_epochs=args.n_epochs,
        gamma=args.gamma,
        gae_lambda=args.gae_lambda,
        ent_coef=args.ent_coef,
        vf_coef=args.vf_coef,
        max_grad_norm=0.5,
        policy_kwargs={"bc_config": cfg},
        seed=args.seed,
        device=args.device,
        verbose=1,
    )

    n_total = sum(p.numel() for p in model.policy.parameters())
    n_actor = sum(p.numel() for p in model.policy.bc_net.parameters())
    if getattr(args, "from_scratch", False):
        # No BC prior loaded — the actor keeps MaskableEdgePolicy._build's fresh init.
        print(f"from-scratch: skipped BC warm-start — {n_actor:,} actor params, {n_total:,} total")
    else:
        # Load the BC trunk + edge_head into the actor (the fresh scalar critic stays at init).
        warm_start_from_bc(model.policy, ckpt)
        print(f"warm-started actor from BC checkpoint: {n_actor:,} actor params, {n_total:,} total")

    if args.freeze_trunk:
        for p in model.policy.bc_net.parameters():
            p.requires_grad_(False)
        print("froze BC trunk+edge_head (critic-only warm-up) — actor is unchanged at repack")

    return model, venv


def save_actor(
    policy, cfg: ModelConfig, args: argparse.Namespace, *, teacher: str, **metadata
) -> Path:
    """Write the deployable BC actor and prove the exact file reloads for export."""
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    repacked = repack_to_bc_checkpoint(
        policy,
        extra={
            "teacher": teacher,
            "ppo_timesteps": int(args.timesteps),
            "ppo_lr": float(args.lr),
            **metadata,
        },
    )
    torch.save(repacked, out_path)
    print(f"saved repacked BC-format checkpoint → {out_path}")

    saved = torch.load(out_path, map_location="cpu", weights_only=True)
    if saved.get("encoding_version") != ENCODING_VERSION:
        raise AssertionError(
            f"repacked checkpoint encoding_version={saved.get('encoding_version')!r} "
            f"!= {ENCODING_VERSION}"
        )
    if EdgePolicyNet.from_checkpoint(saved).config != cfg:
        raise AssertionError("repacked config drifted from the warm-start config")
    print(f"repack verified: {out_path} reloads into a bare EdgePolicyNet (export-ready)")
    return out_path


def snapshot_publisher(args: argparse.Namespace, *, pool_cap: int = 40) -> SnapshotCallback | None:
    if not args.snapshot_dir:
        return None
    callback = SnapshotCallback(args.snapshot_dir, args.snapshot_every, pool_cap=pool_cap)
    print(
        f"snapshot publisher: every {args.snapshot_every} steps → {args.snapshot_dir} "
        f"(consumer pool_cap={args.snapshot_pool_cap})"
    )
    return callback


def train(args: argparse.Namespace) -> Path:
    cfg, ckpt = load_actor(args.checkpoint)
    print(
        f"tracer config: n_envs={args.n_envs} opponents=[{args.opponents}] "
        f"timesteps={args.timesteps} n_steps={args.n_steps} lr={args.lr} gamma={args.gamma}"
    )

    # The tracer keeps the original producer cap. The CLI flag tunes its consumers.
    callback = snapshot_publisher(args)
    model, venv = build_model(cfg, ckpt, args)
    try:
        model.learn(total_timesteps=args.timesteps, progress_bar=False, callback=callback)
    finally:
        # Always reap the env-servers (each DiceWarsEnv owns a Node child) even on error.
        venv.close()

    return save_actor(
        model.policy,
        cfg,
        args,
        teacher="ppo-tracer",
        ppo_gamma=float(args.gamma),
        warm_started_from=str(args.checkpoint),
    )


def build_parser() -> argparse.ArgumentParser:
    return _train_common.build_parser(__doc__)


def main() -> None:
    # Line-buffer stdout/stderr so progress AND a fatal traceback flush immediately even when
    # redirected to a file. Block buffering (the default for a non-tty) otherwise swallows the
    # final traceback on a crash — which masked a fatal env desync as a silent "process gone" for
    # several runs before this was added.
    sys.stdout.reconfigure(line_buffering=True)
    sys.stderr.reconfigure(line_buffering=True)
    args = build_parser().parse_args()
    _validate_args(args)
    train(args)


if __name__ == "__main__":
    main()
