"""Verify the exact archive product and packaged binary on a macOS build host."""
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import subprocess
import sys
import zipfile


def run(*args):
    return subprocess.check_output(args, text=True)


archive, ipa, checks = map(Path, sys.argv[1:])
product = archive / "Products" / "Applications"
app = product / "Vesper.app"
assert list(product.glob("*.app")) == [app], "Expected exactly one Vesper product"
info = plistlib.loads((app / "Info.plist").read_bytes())
identity = {
    "CFBundlePackageType": "APPL",
    "CFBundleIdentifier": "app.vesper.browser.ios",
    "CFBundleExecutable": "Vesper",
    "CFBundleShortVersionString": "0.1.0",
    "CFBundleVersion": "1",
    "UIFileSharingEnabled": True,
    "LSSupportsOpeningDocumentsInPlace": True,
}
assert all(info.get(k) == v for k, v in identity.items()), info
assert info["CFBundleSupportedPlatforms"] == ["iPhoneOS"]
assert sorted(info["UIDeviceFamily"]) == [1, 2]
assert info["MinimumOSVersion"] == "17.0"
assert info["CFBundleIcons"]["CFBundlePrimaryIcon"]["CFBundleIconFiles"]
assert info.get("NSAppTransportSecurity", {}).get("NSAllowsArbitraryLoads") is not True
assert not (app / "embedded.mobileprovision").exists()
binary = app / info["CFBundleExecutable"]
assert binary.is_file() and os.access(binary, os.X_OK)
for name in ["Assets.car", "lake.jpg", "welcome.jpg", "LICENSE"]:
    path = app / name
    assert path.is_file() and path.stat().st_size > 0, name
for name in ["lake.jpg", "welcome.jpg"]:
    assert (app / name).read_bytes() == (Path("../assets") / name).read_bytes()
assert b"CrashAtlasLocalRecorder" in binary.read_bytes(), "Missing local recorder"

mach = []
for p in app.rglob("*"):
    if p.is_symlink() or not p.is_file():
        continue
    with p.open("rb") as stream:
        magic = stream.read(4).hex()
    if magic not in {"cffaedfe", "cefaedfe", "feedface", "feedfacf", "cafebabe", "cafebabf", "bebafeca"}:
        continue
    arch = run("xcrun", "lipo", "-archs", str(p)).split()
    platforms = re.findall(r"^\s*platform\s+(\S+)", run("xcrun", "vtool", "-show-build", str(p)), re.M)
    assert "arm64" in arch and platforms and set(platforms) == {"IOS"}, (str(p), arch, platforms)
    signing = subprocess.run(["codesign", "-d", str(p)], capture_output=True, text=True)
    assert signing.returncode and "not signed at all" in signing.stderr, signing.stderr
    mach.append({"file": str(p.relative_to(app)), "platforms": platforms, "archs": arch, "unsigned": True})
assert any(item["file"] == binary.name for item in mach)
dsym = archive / "dSYMs" / "Vesper.app.dSYM" / "Contents" / "Resources" / "DWARF" / "Vesper"
uuids = lambda path: re.findall(r"UUID: (\S+)", run("xcrun", "dwarfdump", "--uuid", str(path)))
ids = uuids(binary)
assert ids and dsym.is_file() and ids == uuids(dsym)
with zipfile.ZipFile(ipa) as z:
    assert z.testzip() is None
    assert len(set(z.namelist())) == len(z.namelist())
    for name in z.namelist():
        assert name == "Payload/" or name.startswith("Payload/Vesper.app/")
        assert ".." not in Path(name).parts
    for p in app.rglob("*"):
        if not (p.is_symlink() or p.is_file()):
            continue
        member = "Payload/Vesper.app/" + p.relative_to(app).as_posix()
        mode = z.getinfo(member).external_attr >> 16
        if p.is_symlink():
            assert stat.S_ISLNK(mode) and z.read(member).decode() == os.readlink(p)
        else:
            assert z.read(member) == p.read_bytes(), member
            if os.access(p, os.X_OK):
                assert mode & 0o111, member
data = dict(revision=os.environ["GITHUB_SHA"], run=os.environ["GITHUB_RUN_ID"],
            attempt=os.environ["GITHUB_RUN_ATTEMPT"], identifiers=identity, uuid=ids, binaries=mach,
            sha256=hashlib.sha256(ipa.read_bytes()).hexdigest())
(checks / "build.json").write_text(json.dumps(data, indent=2) + "\n")
print("Device archive and IPA verified")
print(json.dumps(data, indent=2))
