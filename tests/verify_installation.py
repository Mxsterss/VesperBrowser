"""Read-only application verification for a Windows build, no profile access.

Use the Application-SHA256.txt file from a trusted copy of this release.
This detects damaged files and mismatches. It cannot authenticate the
publisher or a manifest acquired from an untrusted source.
"""
import argparse
import configparser
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import struct
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT / "tools"))
import omni


def require(result, reason):
    if not result:
        raise ValueError(reason)


def inside(directory, relative):
    require(re.fullmatch(r"[-a-zA-Z0-9._ /+()]+",relative), "Unexpected file name")
    path = PurePosixPath(relative)
    require(not path.is_absolute() and ".." not in path.parts, "Unexpected file name")
    file = (directory / path).resolve(strict=True)
    require(file.is_relative_to(directory) and file.is_file(), "Not an application file")
    return file


def verify(root, manifest):
    root=root.resolve(strict=True)
    seen=set()
    for line in manifest.read_text(encoding="utf-8").splitlines():
        digest, relative = line.split("  ",1)
        require(re.fullmatch(r"[a-f0-9]{64}", digest), "Malformed manifest")
        require(relative not in seen, "Repeated file")
        seen.add(relative)
        file=inside(root,relative)
        with file.open("rb") as stream:
            require(hashlib.file_digest(stream,"sha256").hexdigest()==digest, "Hash mismatch for "+relative)
    for required in ("Core/xul.dll","Core/browser/application.ini","Core/omni.ja",
                     "Core/browser/omni.ja","Licenses/Modified-Source.zip","Vesper.txt"):
        require(required in seen,"Missing "+required)
    for name in ("Vesper.exe","Core/Vesper.exe","Core/VesperPlatform.dll"):
        require(name in seen,"Missing "+name)
        with (root/name).open("rb") as pe:
            require(pe.read(2)==b"MZ", "Missing DOS header")
            pe.seek(0x3c)
            pe.seek(struct.unpack("<I",pe.read(4))[0])
            require(pe.read(6)==b"PE\x00\x00\x64\x86","Not an x64 Windows image")
    for excluded in ("Core/firefox.exe","Core/updater.exe","Core/distribution/policies.json"):
        require(not (root/excluded).exists(),"Unexpected "+excluded)
    config=configparser.ConfigParser()
    config.read(root/"Core/browser/application.ini", encoding="utf-8")
    meta=json.loads((ROOT/"engine/release.json").read_text())
    require(config["App"]["Name"]=="Vesper","Incorrect app")
    require(config["App"]["Profile"]=="Vesper/Gecko","Unexpected profile")
    require(config["App"]["BuildID"]==meta["appBuildID"],"Wrong Vesper application build")
    config.read(root/"Core/platform.ini", encoding="utf-8")
    require(config["Build"]["BuildID"]==meta["buildID"],"Wrong engine build")
    require(config["Build"]["Milestone"]==meta["version"],"Wrong engine milestone")
    require(config["Build"]["SourceStamp"]==meta["sourceStamp"],"Wrong engine source revision")
    print(len(seen),"matching files including x64 Windows executables")
    with zipfile.ZipFile(root/"Licenses/Modified-Source.zip") as sources:
        require(sources.testzip() is None,"Damaged source archive")
        changes=json.loads(sources.read("changes.json"))
        for archive in ("omni.ja","browser/omni.ja"):
            items,preload=omni.read(root/"Core"/archive)
            require(0<preload<=len(items),"Invalid index")
            for part,hashes in changes[archive].items():
                installed=items[part]
                require(hashlib.sha256(installed).hexdigest()==hashes["after"],"Changed "+part)
                member=archive+"/"+part
                if member in sources.namelist():
                    require(sources.read(member)==installed, "Source mismatch for "+part)
            if archive=="omni.ja":
                constants=items["modules/AppConstants.sys.mjs"]
                for key in ("MOZ_UPDATER","MOZ_TELEMETRY_REPORTING","MOZ_CRASHREPORTER"):
                    require((key+": false,").encode() in constants, "Unexpected "+key)
            print(archive,len(changes[archive]),"modified or added entries verified")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("application",type=Path)
    parser.add_argument("manifest",type=Path)
    args=parser.parse_args()
    verify(args.application,args.manifest)
