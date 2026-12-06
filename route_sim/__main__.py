"""`python3 route_sim` starts the simulator in live mode (see build.py)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build  # noqa: E402

build.main(["--watch"] + sys.argv[1:])
