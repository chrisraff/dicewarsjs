"""Exercise the PPO driver with a real CPU policy, checkpoint files and SB3 callbacks.

Use in-process environments and intercept learn() before it starts Node or collects rollouts.
"""

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from _fixtures import write_actor

torch = pytest.importorskip("torch")
pytest.importorskip("sb3_contrib")

from sb3_contrib import MaskablePPO  # noqa: E402
from stable_baselines3.common.vec_env import DummyVecEnv  # noqa: E402

import dicewars_ppo.train as tr  # noqa: E402
from dicewars_ppo.resume_state import (  # noqa: E402
    POINTER_CORRUPT_JSON,
    POINTER_DANGLING_REF,
    POINTER_ENCODING_SKEW,
    POINTER_VERSION_SKEW,
    read_latest_pointer,
    save_resume_checkpoint,
)
from dicewars_ppo.snapshot_callback import SnapshotCallback  # noqa: E402


def _args(tmp_path, *extra):
    path = tmp_path / "bc.pt"
    path.touch()
    return tr.build_parser().parse_args(["--checkpoint", str(path), *extra])


def test_defaults():
    args = tr.build_parser().parse_args([])
    assert not args.from_scratch and args.lr is None and args.ent_coef is None
    assert args.out == "checkpoints/ppo.pt" and args.start_method == "forkserver"
    assert args.state_dir is None and args.checkpoint_every == 50_000
    assert args.eval_dir is None and args.eval_every == 1_000_000
    assert (args.reward_mode, args.terminal_speed_bonus, args.speed_ref) == ("win", 0, None)
    assert (args.territory_reward_coef, args.elim_bounty, args.shaping_clip) == (0, 0, None)
    assert tr._make_logger(args) == (None, [])


@pytest.mark.parametrize("options,error", [
    (["--elim-bounty", "-0.1"], "elim-bounty"),
    (["--terminal-speed-bonus", "0.5"], "speed-ref"),
    (["--from-scratch", "--freeze-trunk"], "mutually exclusive"),
    (["--state-dir", "state", "--freeze-trunk"], "freeze-trunk"),
    (["--checkpoint-every", "0"], "checkpoint-every"),
    (["--eval-every", "0"], "eval-every"),
])
def test_invalid_args(tmp_path, options, error):
    with pytest.raises(SystemExit, match=error):
        tr._validate(_args(tmp_path, *options))


def test_missing_persona_flag_must_not_silently_disable_shaping(tmp_path):
    args = _args(tmp_path)
    del args.elim_bounty
    with pytest.raises(SystemExit, match="elim_bounty"):
        tr._validate(args)


@pytest.fixture
def training(tmp_path, monkeypatch):
    write_actor(tmp_path / "bc.pt")
    job = SimpleNamespace(calls=[], workers=[])

    def workers(thunks, start_method):
        env = DummyVecEnv(thunks)
        env.close = Mock(wraps=env.close)
        job.workers.append((env, start_method))
        return env

    def learn(model, **kwargs):
        job.calls.append((model, kwargs))

    monkeypatch.setattr(tr, "SubprocVecEnv", workers)
    monkeypatch.setattr(MaskablePPO, "learn", learn)
    job.args = _args(
        tmp_path,
        "--n-steps", "2", "--batch-size", "2", "--timesteps", "1000",
        "--start-method", "spawn", "--out", str(tmp_path / "out.pt"),
        "--state-dir", str(tmp_path / "state"),
    )
    return job


@pytest.mark.parametrize("scratch", [False, True])
def test_fresh_driver_and_export_provenance(tmp_path, training, scratch):
    args = training.args
    args.from_scratch = scratch
    tr._validate(args)
    output = torch.load(tr.train(args), weights_only=True)

    (worker, method), = training.workers
    (model, options), = training.calls
    assert method == "spawn" and worker.num_envs == args.n_envs
    assert isinstance(model.env, tr.VecMonitor) and model.env.venv is worker
    worker.close.assert_called_once()
    assert options["total_timesteps"] == 1000 and options.get("reset_num_timesteps", True)
    assert isinstance(options["callback"], tr.ResumeCheckpointCallback)
    assert output["teacher"] == "ppo" and output["from_scratch"] is scratch
    assert output["warm_started_from"] == (None if scratch else args.checkpoint)
    assert (output["ppo_lr"], output["ppo_ent_coef"]) == ((1e-3, 0.01) if scratch else (1e-4, 0))
    warm = all((tensor == 0.125).all() for tensor in output["state_dict"].values())
    assert warm is not scratch


def test_training_publishes_configured_persona_and_installs_logger(tmp_path, training, monkeypatch):
    monkeypatch.chdir(tmp_path)
    args = _args(
        tmp_path, "--out", "agent.pt", "--n-steps", "2", "--batch-size", "2",
        "--state-dir", "state", "--snapshot-dir", "pool", "--snapshot-pool-cap", "17",
        "--eval-dir", "grades", "--log-dir", "runs", "--no-tensorboard",
        "--reward-mode", "placement", "--terminal-speed-bonus", "0.5", "--speed-ref", "200",
        "--territory-reward-coef", "0.02", "--elim-bounty", "0.1", "--shaping-clip", "0.5",
    )
    tr._validate(args)
    output = torch.load(tr.train(args), weights_only=True)
    (model, options), = training.calls
    assert model.logger.get_dir() == "runs"
    model.logger.close()
    snap, resume, grade = options["callback"].callbacks
    assert isinstance(snap, SnapshotCallback) and snap._pool_cap == 17
    assert isinstance(resume, tr.ResumeCheckpointCallback)
    assert isinstance(grade, tr.EvalCheckpointCallback)
    assert grade.eval_dir == tmp_path / "grades"
    assert output["reward_mode"] == "placement"
    assert output["terminal_speed_bonus"] == 0.5 and output["speed_ref"] == 200
    assert output["territory_reward_coef"] == 0.02
    assert output["elim_bounty"] == 0.1 and output["shaping_clip"] == 0.5
    assert model.env.venv.envs[0]._server_kwargs["reward_shaping"] is True


@pytest.mark.parametrize("step", [400, 1000])
def test_resume_honors_absolute_budget_and_reexports(training, monkeypatch, step):
    args = training.args
    tr._validate(args)
    tr.train(args)
    model, _ = training.calls.pop()
    model.num_timesteps = step
    save_resume_checkpoint(model, args.state_dir, step)
    Path(args.out).unlink()

    monkeypatch.setattr(tr, "build_model", Mock(side_effect=AssertionError("unexpected rebuild")))
    assert tr.train(args).is_file()
    if step < 1000:
        (restored, options), = training.calls
        assert restored.num_timesteps == step
        assert options["total_timesteps"] == 1000 - step
        assert options["reset_num_timesteps"] is False
    else:
        assert not training.calls


@pytest.mark.parametrize("reason", [
    POINTER_CORRUPT_JSON, POINTER_VERSION_SKEW, POINTER_ENCODING_SKEW, POINTER_DANGLING_REF,
])
def test_rejected_pointer_halts_before_spawning_workers(training, monkeypatch, capsys, reason):
    monkeypatch.setattr(tr, "classify_latest_pointer", lambda _: reason)
    with pytest.raises(SystemExit) as error:
        tr.train(training.args)
    assert error.value.code == tr.EXIT_POINTER_REJECTED
    assert "Refusing to silently restart" in capsys.readouterr().err
    assert not training.workers and not training.calls


def test_unreadable_resume_reaps_workers_and_halts(training, capsys):
    args = training.args
    tr._validate(args)
    tr.train(args)
    model, _ = training.calls.pop()
    model.num_timesteps = 10
    save_resume_checkpoint(model, args.state_dir, 10)
    pointer = read_latest_pointer(args.state_dir)
    (Path(args.state_dir) / pointer["ckpt"]).write_bytes(b"corrupt")

    with pytest.raises(SystemExit) as error:
        tr.train(args)
    assert error.value.code == tr.EXIT_POINTER_REJECTED
    assert "FATAL" in capsys.readouterr().err and not training.calls
    assert len(training.workers) == 2
    training.workers[-1][0].close.assert_called_once()


def test_log_sinks_and_csv_continuation(tmp_path, monkeypatch, capsys):
    args = _args(tmp_path, "--log-dir", str(tmp_path))
    monkeypatch.setattr(tr, "TensorBoardOutputFormat", Mock())
    sessions = [(0, True, False), (123456, True, True), (150000, False, False)]
    for step, available, disabled in sessions:
        monkeypatch.setattr(tr, "_tensorboard_available", Mock(return_value=available))
        args.no_tensorboard = disabled
        logger, sinks = tr._make_logger(args, resumed_step=step)
        logger.close()
        assert sinks == (["stdout", "csv", "tensorboard"] if step == 0 else ["stdout", "csv"])
        assert (tmp_path / f"progress-{step:09d}.csv").is_file()
    tr.TensorBoardOutputFormat.assert_called_once_with(str(tmp_path))
    assert "CSV only" in capsys.readouterr().err
