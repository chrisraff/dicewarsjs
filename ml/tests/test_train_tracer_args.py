"""Tracer-specific defaults and actor export. Shared flags are tested in the lean tier."""

import pytest
from _fixtures import write_actor

torch = pytest.importorskip("torch")
pytest.importorskip("sb3_contrib")

from sb3_contrib import MaskablePPO  # noqa: E402

import dicewars_ppo.train_tracer as tracer  # noqa: E402


def test_tracer_defaults():
    args = tracer.build_parser().parse_args([])
    assert args.checkpoint == "checkpoints/v2-base/bc_model.pt"
    assert args.out == "checkpoints/ppo-tracer.pt"
    assert (args.learner_seat, args.n_envs, args.timesteps, args.n_steps) == (0, 1, 2048, 512)
    assert (args.batch_size, args.n_epochs, args.lr, args.gamma) == (128, 4, 1e-4, 0.999)
    assert (args.gae_lambda, args.ent_coef, args.vf_coef) == (0.95, 0.0, 0.5)
    assert (args.max_turns, args.seed, args.seed_base, args.device) == (500, 0, 1, "cpu")
    assert args.freeze_trunk is False
    assert (args.snapshot_dir, args.snapshot_every, args.snapshot_pool_cap) == (None, 50_000, 40)


def test_frozen_tracer_exports_warm_started_actor(tmp_path, monkeypatch):
    path = write_actor(tmp_path / "actor.pt")
    args = tracer.build_parser().parse_args([
        "--checkpoint", str(path), "--out", str(tmp_path / "tracer.pt"),
        "--n-steps", "2", "--batch-size", "2", "--freeze-trunk",
    ])

    def learn(model, **kwargs):
        assert all(not p.requires_grad for p in model.policy.bc_net.parameters())
        assert kwargs["total_timesteps"] == args.timesteps

    monkeypatch.setattr(MaskablePPO, "learn", learn)
    result = torch.load(tracer.train(args), weights_only=True)
    assert result["teacher"] == "ppo-tracer" and result["warm_started_from"] == str(path)
    assert all((tensor == 0.125).all() for tensor in result["state_dict"].values())
