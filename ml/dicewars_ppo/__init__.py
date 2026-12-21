"""Masked PPO over a Gymnasium learner seat. Node runs the other seats,
including frozen league snapshots. Keep package imports free of torch and
SB3 so environment workers can load the wire codec independently.
"""

from .constants import ENCODING_VERSION, MAX_EDGES

__all__ = ["ENCODING_VERSION", "MAX_EDGES"]
