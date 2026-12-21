"""Train on packed self-play corpora and export BC or repacked PPO actors.

The synchronous game uses export_weights. For ONNX consumers, export_onnx
also writes the input and output contract and verifies numerical parity.
"""

from .manifest import EXPECTED_ENCODING_VERSION, CorpusManifest, load_manifest

__all__ = ["CorpusManifest", "EXPECTED_ENCODING_VERSION", "load_manifest"]
