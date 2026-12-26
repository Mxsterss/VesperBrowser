"""Shared allowlist for the Windows updater and Gecko Settings page."""
import json
import re
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
MAGIC="VESPER-WINDOWS-X64-1"
BASE_BUILD="20261221173300"
REPO="Mxsterss/VesperBrowser"

def baseline():
    files={}
    for row in (ROOT/"engine/baseline.sha256").read_text(encoding="ascii").splitlines():
        digest,name=row.split("  ")
        if (not re.fullmatch("[0-9a-f]{64}",digest) or
            not re.fullmatch(r"(?:[\w.+-]+/)*[\w.+-]+",name,re.ASCII) or
            any(segment.startswith(".") for segment in name.split("/")) or
            name.lower() in {x.lower() for x in files}):
            raise ValueError("Invalid baseline entry")
        files[name]=digest
    if len(files)!=75 or list(files)!=sorted(files):
        raise ValueError("Unexpected change to the Windows update allowlist")
    return files

def public_hex():
    key=(ROOT/"engine/update-public.hex").read_text(encoding="ascii").strip()
    if not re.fullmatch("[a-f0-9]{130}",key) or not key.startswith("04"):
        raise ValueError("Expected an uncompressed P-256 public key")
    return key

def script():
    return ("export const publicKey="+json.dumps(public_hex())+";\n"
            "export const paths=Object.freeze("+json.dumps(list(baseline()),indent=2)+");\n"
            "export const magic="+json.dumps(MAGIC)+";\n"
            "export const repository="+json.dumps(REPO)+";\n")

if __name__=="__main__":
    print("// Generated from engine/baseline.sha256 and engine/update-public.hex")
    print(f'constexpr char updateMagic[]="{MAGIC}";')
    print(f'constexpr char publicKey[]="{public_hex()[2:]}";')
    print(f'constexpr char baselineBuild[]="{BASE_BUILD}";')
    print("constexpr Source baseline[]={")
    for name,digest in baseline().items():
        print(f'    {{"{name}","{digest}"}},')
    print("};")
