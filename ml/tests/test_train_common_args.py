"""Worker startup, CLI validation and league configuration without the learner stack."""

import argparse
import re
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

pytest.importorskip("gymnasium")

import dicewars_ppo._train_common as tc  # noqa: E402

ML_DIR = Path(__file__).resolve().parents[1]
CFG = SimpleNamespace(max_areas=32, player_count=7)


def _args(tmp_path, *options):
    checkpoint = tmp_path / "model.pt"
    checkpoint.touch()
    return tc.build_parser().parse_args(["--checkpoint", str(checkpoint), *options])


def test_worker_factory_stays_torch_free(tmp_path):
    # Run in a fresh interpreter. Importing the trainer in another test loads torch.
    subprocess.run(
        [sys.executable, "-c", """
import sys, dicewars_ppo._train_common
leaked = set(sys.modules) & {"torch", "sb3_contrib", "stable_baselines3"}
assert not leaked, leaked
"""],
        check=True, cwd=ML_DIR,
    )
    # Serializing ModelConfig would import dicewars_bc.model in the worker.
    thunk = tc._make_env_thunk(CFG, _args(tmp_path), 2)
    for cell in thunk.__closure__:
        assert isinstance(cell.cell_contents, (int, float, str, type(None), argparse.Namespace))


def test_default_fixed_field_starts_without_league_persistence(tmp_path):
    args = _args(tmp_path)
    tc._validate_args(args)
    assert (args.lr, args.ent_coef, args.n_envs, args.gamma) == (1e-4, 0, 1, 0.999)
    assert args.opponents == tc.DEFAULT_OPPONENTS and "ai_lookahead" in args.opponents
    assert (args.reserve_baselines, args.pfsp_epsilon, args.pfsp_k) == (3, 0.05, 2.0)
    server = tc._make_env_thunk(CFG, args, 0)()._server_kwargs
    for key in ("snapshot_manifest", "snapshot_store", "league_state_dir", "league_dump_every"):
        assert server[key] is None


@pytest.mark.parametrize("flag,value,error", [
    ("--reserve-baselines", "-1", "reserve-baselines"),
    ("--pfsp-epsilon", "0", "pfsp-epsilon"),
    ("--pfsp-epsilon", "1.5", "pfsp-epsilon"),
    ("--pfsp-k", "-1", "pfsp-k"),
    ("--pfsp-k", "nan", "pfsp-k"),
    ("--pfsp-k", "inf", "pfsp-k"),
    ("--batch-size", "0", "batch-size"),
    ("--batch-size", "-4", "batch-size"),
    ("--batch-size", "100", "must divide"),
    ("--n-envs", "0", "n-envs"),
    ("--lr", "0", "--lr"),
    ("--ent-coef", "-0.1", "ent-coef"),
    ("--league-dump-every", "0", "league-dump-every"),
    ("--snapshot-store", "disk", "shared directory"),
    ("--checkpoint", "/no/such/file.pt", "not found"),
])
def test_rejects_invalid_configuration_before_spawning_workers(tmp_path, flag, value, error):
    with pytest.raises(SystemExit, match=error):
        tc._validate_args(_args(tmp_path, flag, value))


@pytest.mark.parametrize("flag", ["--snapshot-dir", "--league-state-dir"])
def test_disk_snapshot_store_accepts_either_shared_directory(tmp_path, monkeypatch, flag):
    monkeypatch.chdir(tmp_path)
    args = _args(tmp_path, "--snapshot-store", "disk", flag, "league")
    tc._validate_args(args)
    path = Path(args.snapshot_dir or args.league_state_dir)
    assert path.is_absolute() and path.is_dir()


def test_workers_share_the_league_and_use_disjoint_seed_ranges(tmp_path):
    league, snapshots = tmp_path / "league", tmp_path / "snapshots"
    args = _args(
        tmp_path, "--seed-base", "5", "--snapshot-dir", str(snapshots),
        "--snapshot-store", "disk", "--league-state-dir", str(league), "--league-dump-every", "20",
        "--reserve-baselines", "4", "--pfsp-epsilon", "0.2", "--pfsp-k", "1.5",
    )
    tc._validate_args(args)
    for index, seed in [(0, 5), (3, 3_000_005)]:
        env = tc._make_env_thunk(CFG, args, index)()
        assert (env.max_areas, env.player_count) == (32, 7)
        server = env._server_kwargs
        assert server["seed_base"] == seed
        assert server["snapshot_manifest"] == str(snapshots / "manifest.json")
        assert server["snapshot_store"] == "disk"
        assert server["league_state_dir"] == str(league)
        assert server["league_dump_every"] == 20
        assert server["reserve_baselines"] == 4
        assert server["pfsp_epsilon"] == 0.2 and server["pfsp_k"] == 1.5


@pytest.mark.parametrize("scratch,lr,entropy,expected", [
    (False, None, None, (1e-4, 0)),
    (True, None, None, (1e-3, 0.01)),
    (True, 7e-4, 0.05, (7e-4, 0.05)),
])
def test_explicit_values_override_mode_defaults(scratch, lr, entropy, expected):
    args = SimpleNamespace(from_scratch=scratch, freeze_trunk=False, lr=lr, ent_coef=entropy)
    tc.resolve_from_scratch(args)
    assert (args.lr, args.ent_coef) == expected


def test_cannot_freeze_a_randomly_initialized_trunk():
    with pytest.raises(SystemExit, match="mutually exclusive"):
        tc.resolve_from_scratch(SimpleNamespace(from_scratch=True, freeze_trunk=True))


def test_remaining_timesteps_clamps_overshoot():
    assert [tc._remaining_timesteps(1000, n) for n in (0, 400, 1000, 1500)] == [1000, 600, 0, 0]


def test_unrecoverable_resume_exit_code_matches_launcher():
    launcher = ML_DIR.parent / "scripts" / "shodan" / "ppo-train.sh"
    code = re.search(r"^EXIT_POINTER_REJECTED=(\d+)", launcher.read_text(), re.MULTILINE)
    assert int(code.group(1)) == tc.EXIT_POINTER_REJECTED == 3
