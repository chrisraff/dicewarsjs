"""Exercise the real .pt → JS → index publication path and recovery after rollback."""

import json
import os

import pytest
from _fixtures import callback_model

torch = pytest.importorskip("torch")
pytest.importorskip("sb3_contrib")

from dicewars_ppo.eval_checkpoint_callback import EvalCheckpointCallback  # noqa: E402


def _start(directory, step=0):
    cb = EvalCheckpointCallback(directory, eval_every=100)
    cb.model = callback_model(step)
    cb._on_training_start()
    return cb


def _check_index(directory, steps):
    rows = [json.loads(s) for s in (directory / "index.jsonl").read_text().splitlines()]
    assert [r["step"] for r in rows] == steps
    expected = {"index.jsonl"}
    for row in rows:
        name = f"eval-{row['step']:09d}"
        assert row["createdAt"] and row["id"] == name and row["teacher"] == "ppo-eval"
        for key, suffix in (("weights", "weights.js"), ("fixture", "fixture.json"), ("pt", "pt")):
            assert row[key] == f"{name}.{suffix}"
            expected.add(row[key])
    assert {p.name for p in directory.iterdir()} == expected


def test_eval_every_must_be_positive(tmp_path):
    with pytest.raises(ValueError, match="eval_every"):
        EvalCheckpointCallback(tmp_path, 0)


def test_emits_complete_artifacts_and_final_policy_once(tmp_path):
    cb = _start(tmp_path)
    assert not (tmp_path / "index.jsonl").exists()
    for step in (50, 100, 150, 200, 322):
        cb.num_timesteps = cb.model.num_timesteps = step
        assert cb._on_step()
    cb._on_training_end()
    _check_index(tmp_path, [100, 200, 322])
    cb.model.num_timesteps = 330
    cb._on_training_end()
    _check_index(tmp_path, [100, 200, 322, 330])

    ckpt = torch.load(tmp_path / "eval-000000330.pt", weights_only=True)
    assert ckpt["teacher"] == "ppo-eval" and ckpt["ppo_step"] == 330
    for key, tensor in cb.model.policy.bc_net.state_dict().items():
        assert torch.equal(tensor, ckpt["state_dict"][key])
    assert "export const BC_POLICY = {" in (tmp_path / "eval-000000330.weights.js").read_text()
    assert json.loads((tmp_path / "eval-000000330.fixture.json").read_text())["cases"]


def test_resume_removes_future_siblings_and_resets_cadence(tmp_path):
    cb = _start(tmp_path)
    for step in (300, 100, 200):
        cb._emit(step)
    _check_index(tmp_path, [100, 200, 300])
    cb = _start(tmp_path, 250)
    _check_index(tmp_path, [100, 200])
    for step in (349, 350):
        cb.num_timesteps = step
        assert cb._on_step()
    _check_index(tmp_path, [100, 200, 350])


def test_interrupted_publication_never_exposes_incomplete_checkpoint(tmp_path, monkeypatch):
    cb = _start(tmp_path)
    replace = os.replace

    def interrupt(source, target):
        if target.suffix == ".pt":
            raise OSError("simulated write failure")
        return replace(source, target)

    monkeypatch.setattr(os, "replace", interrupt)
    with pytest.raises(OSError, match="simulated"):
        cb._emit(100)
    _start(tmp_path, 100)
    assert not list(tmp_path.glob("*.tmp"))
    assert not list(tmp_path.glob("*.weights.js"))
    assert not (tmp_path / "index.jsonl").exists()
