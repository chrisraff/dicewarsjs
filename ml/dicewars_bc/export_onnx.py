"""Export a trained BC or repacked PPO actor to ONNX.

    python -m dicewars_bc.export_onnx --ckpt checkpoints/bc_model.pt --out bc_policy.onnx

The graph scores legal moves followed by STOP and returns a value per observation.
The sidecar records the input shapes and whether ONNX Runtime matched PyTorch.
Pass ``--require-parity`` to fail if Runtime is unavailable.
"""

from __future__ import annotations

import argparse
import inspect
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import torch

from .export_inputs import make_example
from .model import EdgePolicyNet, ModelConfig

INPUT_NAMES = ["nodes", "players", "board", "edge_feat", "edge_from", "edge_to", "edge_batch"]
OUTPUT_NAMES = ["edge_logits", "value"]


def export(
    ckpt_path: str | Path, out_path: str | Path, opset: int = 17, require_parity: bool = False
) -> Path:
    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=True)
    model = EdgePolicyNet.from_checkpoint(ckpt)
    config = model.config

    example = make_example(config, [6])  # B=1 single step, for tracing
    out_path = Path(out_path)
    if out_path.is_dir():
        raise IsADirectoryError(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    dynamic_axes = {
        "nodes": {0: "batch"},
        "players": {0: "batch", 1: "players"},
        "board": {0: "batch"},
        "edge_feat": {0: "edges"},
        "edge_from": {0: "edges"},
        "edge_to": {0: "edges"},
        "edge_batch": {0: "edges"},
        "edge_logits": {0: "edges"},
        "value": {0: "batch"},
    }

    export_kwargs = dict(
        input_names=INPUT_NAMES,
        output_names=OUTPUT_NAMES,
        dynamic_axes=dynamic_axes,
        opset_version=opset,
        do_constant_folding=True,
    )
    # PyTorch 2.9 defaults to dynamo, which uses dynamic_shapes instead. On older
    # releases the TorchScript path is the only one available.
    if "dynamo" in inspect.signature(torch.onnx.export).parameters:
        export_kwargs["dynamo"] = False

    # A failed check must leave an existing model and its verification record intact.
    sidecar = out_path.with_suffix(out_path.suffix + ".json")
    with TemporaryDirectory(dir=out_path.parent) as directory:
        staged = Path(directory) / out_path.name
        torch.onnx.export(model, example, str(staged), **export_kwargs)
        _assert_dynamic_axes(staged, dynamic_axes)
        parity = _check_parity(model, staged, example, require_parity)
        metadata = _contract(ckpt, config, opset, parity)
        staged_meta = staged.with_name(sidecar.name)
        staged_meta.write_text(json.dumps(metadata, indent=2) + "\n")
        # A reader must never see the old approval beside new weights.
        sidecar.unlink(missing_ok=True)
        staged.replace(out_path)
        staged_meta.replace(sidecar)

    print(f"Exported ONNX → {out_path}")
    print(f"Wrote contract sidecar → {sidecar}")
    return out_path


def _assert_dynamic_axes(out_path: Path, dynamic_axes: dict) -> None:
    """Check the written graph even when Runtime cannot run parity checks."""
    try:
        import onnx
    except ImportError:
        return
    graph = onnx.load(str(out_path)).graph
    inputs = {vi.name: vi for vi in graph.input}
    # Validate names first so a renamed input cannot silently skip its axis checks.
    missing = [n for n in INPUT_NAMES if n not in inputs]
    if missing:
        raise RuntimeError(
            f"Exported ONNX is missing expected input(s) {missing} — the legacy "
            f"TorchScript exporter was not used (did torch.onnx.export change?)."
        )
    for name, axes in dynamic_axes.items():
        vi = inputs.get(name)
        if vi is None:
            continue  # output axes (edge_logits/value) aren't graph inputs
        dims = vi.type.tensor_type.shape.dim
        for axis in axes:
            if not dims[axis].dim_param:
                raise RuntimeError(
                    f"Exported ONNX froze input '{name}' axis {axis} to a constant "
                    f"({dims[axis].dim_value}) — expected a dynamic dim. The legacy "
                    f"TorchScript exporter was not used (did torch.onnx.export change?)."
                )


def _check_parity(model, out_path: Path, example, strict: bool) -> dict:
    try:
        import onnxruntime as ort
    except ImportError as exc:
        msg = (
            "onnxruntime not installed — CANNOT verify ONNX↔PyTorch parity "
            "(install ml[onnx]); the exported model is UNVERIFIED."
        )
        if strict:
            raise RuntimeError(f"{msg} (--require-parity was set)") from exc
        print(f"WARNING: {msg}")
        return {"checked": False, "reason": "onnxruntime-not-installed"}

    sess = ort.InferenceSession(str(out_path), providers=["CPUExecutionProvider"])
    tol = 1e-4
    max_logit_err = 0.0
    max_value_err = 0.0
    # Only a batch larger than one exercises the cross-step edge index offset.
    examples = [
        ("B=1 single step", example),
        ("B=2 multi-step", make_example(model.config, [4, 5], seed=1)),
    ]
    for label, example in examples:
        with torch.no_grad():
            torch_logits, torch_value = model(*example)
        feeds = {name: t.numpy() for name, t in zip(INPUT_NAMES, example, strict=True)}
        ort_logits, ort_value = sess.run(OUTPUT_NAMES, feeds)

        logit_err = float(np.abs(ort_logits - torch_logits.numpy()).max())
        value_err = float(np.abs(ort_value - torch_value.numpy()).max())
        # A plain > comparison would accept NaN and record zero error.
        if not (logit_err <= tol and value_err <= tol):
            raise RuntimeError(
                f"ONNX/PyTorch parity FAILED on {label}: max |Δlogits|={logit_err:.2e}, "
                f"max |Δvalue|={value_err:.2e} (tol {tol:.0e})."
            )
        max_logit_err = max(max_logit_err, logit_err)
        max_value_err = max(max_value_err, value_err)
        print(
            f"ORT parity OK ({label}): max |Δlogits|={logit_err:.2e}, max |Δvalue|={value_err:.2e}"
        )
    return {
        "checked": True,
        "tol": tol,
        "maxLogitErr": max_logit_err,
        "maxValueErr": max_value_err,
    }


def _contract(ckpt: dict, config: ModelConfig, opset: int, parity: dict) -> dict:
    def spec(name: str, dtype: str, shape: list) -> dict:
        return {"name": name, "dtype": dtype, "shape": shape}

    return {
        "encodingVersion": ckpt.get("encoding_version"),
        "teacher": ckpt.get("teacher"),
        "opset": opset,
        "parityChecked": parity.get("checked", False),
        "parity": parity,
        "modelConfig": config.to_dict(),
        "featureNames": ckpt.get("feature_names"),
        "io": {
            "inputs": [
                spec("nodes", "float32", ["batch", config.max_areas, config.node_features]),
                spec("players", "float32", ["batch", "players", config.player_features]),
                spec("board", "float32", ["batch", config.board_features]),
                spec("edge_feat", "float32", ["edges", config.edge_features]),
                spec("edge_from", "int64", ["edges"]),
                spec("edge_to", "int64", ["edges"]),
                spec("edge_batch", "int64", ["edges"]),
            ],
            "outputs": [
                spec("edge_logits", "float32", ["edges"]),
                spec("value", "float32", ["batch", 2]),
            ],
        },
        "notes": [
            "Single-step inference: B=1, edge_batch all zeros. The last edge is STOP.",
            "Every edge is legal (legal set = getValidMoves + STOP); argmax(edge_logits) "
            "→ {from,to} from edge_index, or STOP → null. No masking needed.",
            "edge_from/edge_to are territory ids; build them from getValidMoves the same "
            "way src/arena/encodeObservation.js does (winProb, atk/8, def/8, isStop).",
        ],
    }


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Export a BC checkpoint to ONNX (DiceWarsJS ml-bot)")
    p.add_argument("--ckpt", required=True, help="Trained checkpoint (.pt from train.py)")
    p.add_argument("--out", default="bc_policy.onnx", help="Output .onnx path")
    p.add_argument("--opset", type=int, default=17)
    p.add_argument(
        "--require-parity",
        action="store_true",
        help="Fail (don't warn) if onnxruntime is unavailable to verify ONNX↔PyTorch parity",
    )
    return p


def main() -> None:
    args = build_parser().parse_args()
    export(args.ckpt, args.out, opset=args.opset, require_parity=args.require_parity)


if __name__ == "__main__":
    main()
