"""Network-free tests for the pinned Windows build process."""
import configparser
import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
import warnings
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import omni
import release
import upgrade_index
import webpayload


class Artifacts(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)

    def test_prefetch_boundaries_and_repeatability(self):
        data = {"a": b"x", "folder/filé": b"b" * 32768, "c": b"more"}
        p = self.root / "omni.ja"
        for preload in range(len(data) + 1):
            with self.subTest(preload=preload):
                omni.write(p, data, preload)
                source = p.read_bytes()
                self.assertEqual(source[4:8], b"PK\x01\x02")
                self.assertEqual(omni.read(p), (data, preload))
                omni.write(p, *omni.read(p))
                self.assertEqual(source, p.read_bytes())

    def test_duplicate_archive_entry_and_broken_index(self):
        p = self.root / "omni.ja"
        omni.write(p, {"abc": b"123"}, 1)
        damaged = bytearray(p.read_bytes())
        damaged[-6] ^= 32
        with self.assertRaises(ValueError):
            omni.standard(damaged)
        with warnings.catch_warnings(), zipfile.ZipFile(p, "w") as archive:
            warnings.simplefilter("ignore", UserWarning)
            archive.writestr("a", "first")
            archive.writestr("a", "second")
        with self.assertRaises(ValueError):
            omni.read(p)

    def test_delta_matches_entire_final_omni(self):
        keep = bytes(range(256)) * 500
        p = self.root / "omni.ja"
        omni.write(p, {"old.js": b"v1", "same.dat": keep, "removed": b"removed"}, 0)
        old = p.read_bytes()
        omni.write(p, {"same.dat": keep, "old.js": b"v2", "new.js": b"new"}, 2)
        new = p.read_bytes()
        patch = webpayload.delta(old, new)
        self.assertLess(len(patch), len(keep) // 10)
        self.assertEqual(webpayload.apply(old, patch), new)
        for invalid in [patch[:-1], patch+b"extra", b"XXXX"+patch[4:]]:
            with self.assertRaises((ValueError,struct.error)):
                webpayload.apply(old, invalid)
        with self.assertRaises(ValueError):
            webpayload.apply(b"", patch)

    def test_previous_installation_relocations(self):
        p = self.root / "omni.ja"
        same = bytes(range(256))*100
        # A previous change is reverted. That body must be sent literally,
        # even though its bytes are present in the pristine Mozilla source.
        original={"a.js":same, "b.css":b"old"*68, "c.ftl":same[64:]}
        omni.write(p, original, 1)
        pristine=p.read_bytes()
        omni.write(p, {"extra.js":b"Vesper"*17, **original, "b.css":b"changed"*37}, 2)
        old=p.read_bytes()
        omni.write(p, {**original, "shell.js":b"new script"*9}, 2)
        updated=p.read_bytes()
        spans=upgrade_index.relocations(pristine,old)
        patch=webpayload.delta(pristine,updated,spans)
        self.assertEqual(webpayload.apply(pristine,patch),updated)
        self.assertIn(b"old"*68,patch)
        self.assertNotIn(same,patch)
        local=bytearray(patch)
        pos=12
        while pos<len(local):
            offset,length=struct.unpack_from("<II",local,pos)
            if offset==webpayload.LITERAL:
                pos+=length
            else:
                mapped=[dest+offset-a for a,b,dest in spans if a<=offset and offset+length<=b]
                self.assertEqual(len(mapped),1)
                struct.pack_into("<I",local,pos,mapped[0])
            pos+=8
        self.assertEqual(webpayload.apply(old,local),updated)

    def test_unexpected_compression_not_silently_copied(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as z:
            z.writestr("example", b"test" * 100)
        with self.assertRaises(ValueError):
            webpayload.entries(buf.getvalue())

    def test_pinned_media_never_trusts_bad_cache(self):
        p = self.root / "package.exe"
        p.write_bytes(b"expected")
        digest = hashlib.sha512(p.read_bytes()).hexdigest()
        args = ("https://example.test/package.exe", self.root, "sha512", digest, False)
        self.assertEqual(release.get(*args), p)
        p.write_bytes(b"modified")
        with self.assertRaises(ValueError):
            release.get(*args)
        p.unlink()
        with self.assertRaises(FileNotFoundError):
            release.get(*args)

    def test_manifest_and_cleanup_have_no_unbounded_remove(self):
        app = self.root / "app"
        (app / 'Core/browser').mkdir(parents=True)
        for name in ('Vesper.exe', 'Core/omni.ja', 'Core/browser/omni.ja'):
            (app / name).write_bytes(name.encode())
        release.listfiles(self.root, app)
        checks = (self.root / 'Application-SHA256.txt').read_text().splitlines()
        self.assertEqual(len(checks), 3)
        instructions = (self.root / 'files.nsh').read_text()
        self.assertIn('PlainDirectory', instructions)
        self.assertNotIn('RMDir /r', instructions)
        self.assertNotIn('*', instructions)
        for line in checks:
            digest, name = line.split('  ')
            self.assertEqual(webpayload.file_hash(app / name), digest)
            self.assertIn(name.replace('/', '\\'), instructions)

    def test_version_pins_and_profile_identity(self):
        ini = configparser.ConfigParser()
        ini.read(ROOT / "engine/application.ini")
        meta = release.META
        self.assertEqual(meta['version'], ini["App"]["Version"])
        self.assertEqual(meta['appBuildID'], ini["App"]["BuildID"])
        self.assertRegex(meta['appBuildID'], r"^[0-9]{14}$")
        self.assertGreater(meta['appBuildID'], meta['buildID'])
        self.assertEqual(meta['sourceStamp'], ini["App"]["SourceStamp"])
        self.assertEqual(ini["App"]["Profile"], "Vesper/Gecko")
        self.assertEqual(ini["App"]["RemotingName"], "vesper")
        self.assertEqual(len(bytes.fromhex(meta["win64"]["sha512"])), 64)
        self.assertEqual(release.VERSION, json.loads((ROOT / "package.json").read_text())["version"])
        self.assertIn(meta["win64"]["name"], (ROOT / "installer/ReadMe.txt").read_text())
        self.assertIn(release.VERSION, (ROOT / "engine/NOTICE.txt").read_text())


if __name__ == "__main__":
    unittest.main()
