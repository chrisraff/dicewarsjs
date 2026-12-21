"""Exercise the BC trainer on the smallest real packed corpus."""

import pytest
from _fixtures import default_corpus

torch = pytest.importorskip("torch")

from dicewars_bc.train import _selection_score, build_parser, train  # noqa: E402


@pytest.fixture
def fit(tmp_path):
    corpus = default_corpus(tmp_path / "corpus")

    def run(*extra):
        args = build_parser().parse_args([
            "--corpus", str(corpus), "--out", str(tmp_path / "ckpt"),
            "--device", "cpu", "--epochs", "3", "--batch-size", "4", "--val-frac", "0.34",
            "--node-hidden", "8", "--player-hidden", "8", "--context-hidden", "16",
            "--edge-hidden", "16", *extra,
        ])
        return torch.load(train(args), weights_only=True)

    return run


def test_default_selection_and_focal_training(fit):
    plain = fit()
    assert plain["encoding_version"] == 3
    assert plain["teacher"] == "Lookahead"
    assert plain["config"]["max_areas"] == 6
    assert plain["config"]["player_count"] == 2
    assert plain["selection_metric"] == "val_acc"
    assert 0 <= plain["selection_accuracy"] == plain["val_accuracy"] <= 1
    assert plain["stop_weight"] == 1.0
    assert 0 <= plain["stop_rate"] <= 1
    assert plain["stop_cal_in_band"] is None

    # Same corpus and seed. The focal flag must affect the loss, not just metadata.
    focal = fit("--focal-gamma", "2.0")
    assert (plain["focal_gamma"], focal["focal_gamma"]) == (0.0, 2.0)
    assert any(
        not torch.equal(value, focal["state_dict"][key])
        for key, value in plain["state_dict"].items()
    )


def test_select_by_teacher_stop_rate_warns_on_degenerate_target(fit, capsys):
    ckpt = fit("--select-by", "stop-cal", "--stop-weight", "0.5")
    assert ckpt["selection_metric"] == "val_stop_cal"
    assert ckpt["stop_weight"] == 0.5
    assert ckpt["target_stop_rate"] == ckpt["teacher_stop_rate"] in (0.0, 1.0)
    assert ckpt["stop_cal_in_band"] == (abs(ckpt["stop_rate"] - ckpt["target_stop_rate"]) <= 0.02)
    assert "degenerate" in capsys.readouterr().out.lower()


@pytest.mark.parametrize("target,band,in_band", [(0.137, 0.0, False), (0.5, 0.5, True)])
def test_explicit_stop_target_warns_only_outside_band(fit, capsys, target, band, in_band):
    ckpt = fit(
        "--select-by", "stop-cal", "--target-stop-rate", str(target), "--stop-band", str(band)
    )
    assert ckpt["target_stop_rate"] == target
    assert ckpt["stop_cal_in_band"] is in_band
    assert ("WARNING" in capsys.readouterr().out) is not in_band


def test_stop_calibration_ranks_in_band_by_accuracy_then_out_of_band_by_distance():
    def score(stop_rate, acc):
        return _selection_score(stop_rate, acc, target=0, stop_band=0.02)

    assert score(0.01, 0.6) > score(0.02, 0.1) > score(0.03, 0.99)
    assert score(0.03, 0.1) > score(0.04, 0.99)


@pytest.mark.parametrize("flag,value", [
    ("--epochs", "0"), ("--stop-weight", "-0.5"), ("--focal-gamma", "-1.0"),
    ("--target-stop-rate", "1.5"), ("--stop-band", "-0.02"),
])
def test_rejects_invalid_args_before_loading_corpus(flag, value):
    args = build_parser().parse_args(["--corpus", "/nonexistent", flag, value])
    with pytest.raises(ValueError, match=flag):
        train(args)


def test_trainer_can_overfit_without_validation_split(fit):
    ckpt = fit("--epochs", "200", "--batch-size", "7", "--val-frac", "0.0", "--lr", "0.01")
    assert ckpt["selection_metric"] == "train_acc"
    assert ckpt["val_accuracy"] is None
    assert ckpt["selection_accuracy"] >= 0.7
