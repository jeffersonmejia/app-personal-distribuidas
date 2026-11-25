"""Tests for parsing the current Colab session listing format."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

RUNNER_DIR = Path(__file__).resolve().parents[3] / "tooling" / "scripts" / "ml"
sys.path.insert(0, str(RUNNER_DIR))

from colab_openrca2 import session_list_contains


class ColabSessionListingTest(unittest.TestCase):
    def test_matches_current_bracketed_session_listing(self) -> None:
        output = "[ml] m-s-usw1c4-example | Hardware: CPU | Shape: Standard"
        self.assertTrue(session_list_contains(output, "ml"))

    def test_matches_legacy_unbracketed_session_listing(self) -> None:
        self.assertTrue(session_list_contains("ml\n", "ml"))

    def test_does_not_match_a_session_name_prefix(self) -> None:
        self.assertFalse(session_list_contains("[ml-extra] runtime-id", "ml"))


if __name__ == "__main__":
    unittest.main()
