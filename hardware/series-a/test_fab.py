"""Regression test using two faulted copies of the clicker files, kept in a temporary directory."""

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from check_fab import check


class FabricationTests(unittest.TestCase):
    def inject(self, fault):
        base = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as root:
            shutil.copytree(base / "tx", Path(root) / "tx")
            archive = Path("tx/tx-gerbers-REVIEW.zip")
            with ZipFile(base / archive) as src, ZipFile(Path(root) / archive, "w") as out:
                for n in src.namelist():
                    data = src.read(n)
                    if n.endswith(".gtl"):
                        if fault == "open":
                            track = b"X17470000Y-86260000D02*\nX17470000Y-88200000D01*\n"
                            self.assertIn(track, data)
                            data = data.replace(track, b"")
                        else:
                            data = data.replace(
                                b"M02*", b"D37*\nX17470000Y-87000000D02*\nX18530000Y-87000000D01*\nM02*"
                            )
                    out.writestr(n, data)
            old = Path.cwd()
            try:
                os.chdir(root)
                with self.assertRaises(AssertionError) as result:
                    check("tx")
                self.assertEqual(result.exception.args[0][0], fault)
            finally:
                os.chdir(old)

    def test_removed_usb_track(self):
        self.inject("open")

    def test_bridged_usb_pair(self):
        self.inject("short")


if __name__ == "__main__":
    unittest.main()
