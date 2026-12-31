"""Local tests. Signing fixtures are transient and use a throwaway key."""
import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"tools"))
import publish
import release
import update_metadata
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec


class Publisher(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root=Path(folder.name)
        self.app=self.root/"app"
        self.feed=self.root/"updates"
        self.notes=self.root/"notes.txt"
        self.notes.write_text("Changes\nNew theme\nSmaller downloads\n",encoding="utf-8")
        self.key=ec.generate_private_key(ec.SECP256R1())
        pin=self.key.public_key().public_bytes(serialization.Encoding.X962,
                                             serialization.PublicFormat.UncompressedPoint).hex()
        version=(ROOT/"VERSION").read_text().strip()
        self.build=json.loads((ROOT/"engine/release.json").read_text())["appBuildID"]
        files={"Core/browser/application.ini":("[App]\nProfile=Vesper/Gecko\nBuildID="+self.build+"\n").encode(),
               "Core/component.dll":b"unchanged","Vesper.exe":bytes(range(256))*9,
               "Vesper.txt":("Vesper Browser "+version+"\r\n").encode()}
        self.old={}
        for name,data in files.items():
            path=self.app/name
            path.parent.mkdir(exist_ok=True,parents=True)
            path.write_bytes(data)
            self.old[name]=publish.sha(data if data==b"unchanged" else b"old bytes")
        for key,value in [("baseline",lambda:self.old),("public_hex",lambda:pin),("CHUNK",80)]:
            change=mock.patch.object(publish,key,value)
            self.addCleanup(change.stop)
            change.start()

    def make(self):
        with contextlib.redirect_stdout(io.StringIO()):
            return publish.make(self.app,self.feed,self.key,self.notes)

    def test_deterministic_signed_chunks_and_skipped_baseline(self):
        raw=self.make()
        self.assertEqual(raw,self.make())
        self.assertEqual(publish.verify_feed(self.feed,self.app)[0].split()[0],self.build)
        rows=publish.verify_bytes(raw)[3:]
        self.assertEqual(rows[1].split()[2:4],["-","0"])
        self.assertGreater(len(list((self.feed/"objects").glob("*.vup"))),3)
        with self.assertRaisesRegex(ValueError,"signature"):
            publish.verify_bytes(raw[:40]+bytes([raw[40]^1])+raw[41:])
        part=next((self.feed/"objects").glob("*.vup"))
        data=part.read_bytes()
        part.write_bytes(bytes([data[0]^1])+data[1:])
        with self.assertRaisesRegex(ValueError,"mismatch"):
            publish.verify_feed(self.feed)
        part.write_bytes(data[:-1])
        with self.assertRaisesRegex(ValueError,"size"):
            publish.verify_feed(self.feed)

    def test_changed_release_cannot_reuse_a_build_number(self):
        first=self.make()
        self.notes.write_text("Modified title\nStill valid notes")
        with self.assertRaisesRegex(ValueError,"already published"):
            self.make()
        self.assertEqual((self.feed/"stable.v1").read_bytes(),first)

    def test_changed_application_or_profile_files_are_never_published_in_error(self):
        self.make()
        file=self.app/"logins.json"
        file.write_bytes(b"dummy")
        with self.assertRaises(ValueError):
            self.make()
        file.unlink()
        (self.app/"Core/component.dll").write_bytes(b"not expected")
        with self.assertRaisesRegex(ValueError,"differs"):
            publish.verify_feed(self.feed,self.app)
        with self.assertRaisesRegex(ValueError,"previous build"):
            publish.validate_app(self.app,self.old)

    def test_symlink_and_nonrelease_inputs_rejected(self):
        test=self.app/"Core"/"component.dll"
        test.unlink()
        try:test.symlink_to(self.notes)
        except OSError:self.skipTest("test needs symlinks")
        with self.assertRaises(ValueError):self.make()

    def test_patch_notes_are_plain_text_and_bounded(self):
        for text in ["", "Headline", "Headline\n"+("a"*257),
                     "Title\nspoof\u202e.exe","Title\n"+("\n".join(["item"]*9))]:
            self.notes.write_text(text,encoding="utf-8")
            with self.assertRaises(ValueError):publish.notes_body(self.notes)

    def test_wrong_or_in_tree_signing_key(self):
        with self.assertRaisesRegex(ValueError,"outside"):
            publish.signing_key(ROOT/"VERSION")
        file=self.root/"test.pem"
        file.write_bytes(ec.generate_private_key(ec.SECP256R1()).private_bytes(
            serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
        with self.assertRaisesRegex(ValueError,"does not match"):publish.signing_key(file)


class Distribution(unittest.TestCase):
    def test_installation_metadata_covers_only_approved_paths(self):
        names=update_metadata.baseline()
        self.assertEqual(len(names),75)
        for name in names:
            self.assertTrue(name.startswith(("Licenses/","Core/")) or name in {"Vesper.exe","Vesper.txt"})
            self.assertNotIn("..",name)
        self.assertEqual(len(update_metadata.public_hex()),130)
        self.assertIn(update_metadata.public_hex(),update_metadata.script())
        self.assertEqual(update_metadata.REPO,"Mxsterss/VesperBrowser")

    def test_source_list_excludes_profile_and_key_material(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve()
            for name in ("LICENSE","VERSION","package.json","package-lock.json","README.md",
                         ".gitattributes",".gitignore","tools/sample.py","app/logins.json",
                         "tools/secret.pem","tests/.env","tests/profiles/qa/report.json",
                         "docs/places.sqlite","engine/installs.ini","assets/cookies.json"):
                p=root/name
                p.parent.mkdir(exist_ok=True,parents=True)
                p.touch()
            with mock.patch.object(release,"ROOT",root):
                self.assertEqual([name for name,_ in release.source_members() if "/" in name],
                                 ["tools/sample.py"])

    def test_update_state_machine_never_contacts_github_in_the_background(self):
        import re
        src=(ROOT/"app/modules/Maintenance.sys.mjs").read_text()
        self.assertEqual(src.count("await fetch("),1)
        self.assertEqual(src.count("await request("),3)
        self.assertIn('credentials:"omit"',src)
        self.assertIn('redirect:"error"',src)
        self.assertIn('const channel="/updates/v2/"',src)
        self.assertIn('feed+commit+channel+"stable.v1"',src)
        self.assertIn('feed+commit+channel+"objects/"',src)
        # Page load and subscription must never trigger a check or a download.
        startup=src[src.index("export async function showReceipt"):]
        watch=src[src.index("export function watch"):src.index("export function cancel")]
        for snippet in (startup,watch):
            self.assertIsNone(re.search(r"\b(check|request|fetch|download)\s*\(",snippet))
        settings=(ROOT/"app/modules/UpdateUI.sys.mjs").read_text()
        self.assertIn("()=>updates.check(topWin())",settings)
        self.assertIn("()=>updates.download(topWin())",settings)
        self.assertIn("()=>updates.restart(topWin())",settings)


if __name__=="__main__":unittest.main()
