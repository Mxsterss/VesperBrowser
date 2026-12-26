"""Create a small relocation table for a known, verified previous release.

Each run describes only offsets of identical uncompressed *members*. No
headers, local path names, profile information or script contents are saved.
Pass the pristine extracted core, an installed Vesper application folder,
and its release Application-SHA256.txt to reproduce the checked-in table.
"""
import argparse
import hashlib
import json
from pathlib import Path
import webpayload


def relocations(pristine, previous):
    src = webpayload.entries(pristine)
    installed = webpayload.entries(previous)
    runs = []
    for name, (start, end) in sorted(src.items(), key=lambda item:item[1]):
        if end - start < 24:
            continue
        if name not in installed:
            runs.append(None)
            continue
        dest, last = installed[name]
        if pristine[start:end] != previous[dest:last]:
            runs.append(None)
            continue
        if runs and runs[-1] and runs[-1][2]-runs[-1][0] == dest-start:
            runs[-1][1] = end
        else:
            runs.append([start, end, dest])
    return [run for run in runs if run]


def collect(core, installed, manifest):
    expected={name:sha for sha,name in
              (line.split("  ",1) for line in manifest.read_text().splitlines())}
    result={}
    for path in ("omni.ja","browser/omni.ja"):
        clean=(core/path).read_bytes()
        prior=(installed/"Core"/path).read_bytes()
        digest=hashlib.sha256(prior).hexdigest()
        if digest != expected["Core/"+path]:
            raise ValueError(f"Different previous archive: {path}")
        result[path]={"pristine":hashlib.sha256(clean).hexdigest(),"previous":digest,
                      "length":len(prior),"ranges":relocations(clean,prior)}
    return result


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("pristine_core",type=Path)
    p.add_argument("previous_app",type=Path)
    p.add_argument("manifest",type=Path)
    opts=p.parse_args()
    print(json.dumps(collect(opts.pristine_core,opts.previous_app,opts.manifest),indent=2))
