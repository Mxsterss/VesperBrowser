#!/usr/bin/env python3
"""Prepare a signed, manual Windows update. This tool never contacts GitHub."""
import argparse
import base64
import configparser
import gzip
import hashlib
import io
import json
import re
import shutil
import subprocess
import os
from pathlib import Path

from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import ec,utils
from cryptography.exceptions import InvalidSignature
import webpayload
from update_metadata import ROOT,baseline,public_hex,MAGIC,BASE_BUILD

CHUNK=4*1024*1024
LIMIT=256*1024*1024
OMNIS={"Core/browser/omni.ja","Core/omni.ja"}

def sha(data):
    return hashlib.sha256(data).hexdigest()

def signing_key(path):
    path=path.resolve(strict=True)
    if path.is_relative_to(ROOT):
        raise ValueError("Keep the signing key outside the source tree")
    key=serialization.load_pem_private_key(path.read_bytes(),password=None)
    if not isinstance(key,ec.EllipticCurvePrivateKey) or not isinstance(key.curve,ec.SECP256R1):
        raise ValueError("Expected a P-256 signing key")
    if key.public_key().public_bytes(serialization.Encoding.X962,serialization.PublicFormat.UncompressedPoint).hex()!=public_hex():
        raise ValueError("Key does not match the update public key")
    return key

def sign(key,body):
    signature=key.sign(body,ec.ECDSA(hashes.SHA256(),deterministic_signing=True))
    return b"".join(x.to_bytes(32,"big") for x in utils.decode_dss_signature(signature))

def verify_bytes(data):
    body,separator,signature=data[:-1].rpartition(b"\n")
    if data[-1:]!=b"\n" or not separator or not re.fullmatch(b"[0-9a-f]{128}",signature):
        raise ValueError("Malformed signature")
    key=ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(),bytes.fromhex(public_hex()))
    sig=utils.encode_dss_signature(int(signature[:64],16),int(signature[64:],16))
    try:
        key.verify(sig,body+b"\n",ec.ECDSA(hashes.SHA256()))
    except InvalidSignature as err:
        raise ValueError("Wrong manifest signature") from err
    lines=body.decode("ascii").splitlines()
    if len(lines)!=3+len(baseline()) or lines[0]!=MAGIC:
        raise ValueError("Wrong manifest format")
    return lines

def validate_app(root,expected=None):
    files=dict(webpayload.files(root))
    if files.keys()!=baseline().keys() or any(p.is_symlink() for p in root.rglob("*")):
        raise ValueError("Use a pristine Windows application build with the 75 expected files")
    if expected:
        for name,digest in expected.items():
            if webpayload.file_hash(files[name])!=digest:
                raise ValueError("Unexpected previous build file "+name)
    return files

def notes_body(path):
    lines=path.read_text(encoding="utf-8").strip().splitlines()
    if not 2<=len(lines)<=9 or len(lines[0])>85 or any(not l.strip() or len(l)>256 or not l.isprintable() for l in lines):
        raise ValueError("Supply one short title and one to eight short, plain-text notes")
    return base64.b64encode("\n".join(lines).encode("utf-8")).decode("ascii")

def object_parts(digest,size):
    for i in range((size+CHUNK-1)//CHUNK):
        yield digest+f".{i}.vup"

def verify_feed(feed,app=None,manifest=None):
    """Validate a local checkout before pushing. No signing key required."""
    data=manifest if manifest is not None else (feed/"stable.v1").read_bytes()
    if len(data)>32768:
        raise ValueError("Oversized manifest")
    lines=verify_bytes(data)
    installed=validate_app(app) if app else {}
    old=baseline()
    total=0
    for name,line in zip(old,lines[3:],strict=True):
        digest,raw,payload,packed,path=line.split(" ")
        size,transfer=int(raw),int(packed)
        if (path!=name or not re.fullmatch("[0-9a-f]{64}",digest)
            or not 0<size<=LIMIT or not 0<=transfer<=LIMIT):
            raise ValueError("Invalid metadata for "+name)
        if installed and (installed[name].stat().st_size!=size or webpayload.file_hash(installed[name])!=digest):
            raise ValueError("App differs from signed feed at "+name)
        if not transfer:
            if payload!="-" or digest!=old[name]:raise ValueError("Missing object for "+name)
            continue
        if not re.fullmatch("[0-9a-f]{64}",payload):
            raise ValueError("Invalid object name")
        total+=transfer
        if total>1024**3:raise ValueError("Update too large")
        packed_data=io.BytesIO()
        for part in object_parts(payload,transfer):
            obj=feed/"objects"/part
            if obj.is_symlink() or obj.stat().st_size!=min(CHUNK,transfer-packed_data.tell()):
                raise ValueError("Unexpected chunk size for "+name)
            packed_data.write(obj.read_bytes())
        if sha(packed_data.getbuffer())!=payload:
            raise ValueError("Compressed object mismatch for "+name)
        packed_data.seek(0)
        with gzip.GzipFile(fileobj=packed_data) as stream:
            contents=stream.read(size+1)
        if len(contents)!=size or sha(contents)!=digest:
            raise ValueError("File hash mismatch for "+name)
    return lines[1],total

def make(app,feed,key,notes,bootstrap=None,previous=None):
    version=(ROOT/"VERSION").read_text().strip()
    build=json.loads((ROOT/"engine/release.json").read_text())["appBuildID"]
    if not re.fullmatch(r"\d{1,4}\.\d{1,4}\.\d{1,4}",version) or not re.fullmatch(r"\d{14}",build) or build<=BASE_BUILD:
        raise ValueError("Invalid release version or build ID")
    files=validate_app(app)
    ini=configparser.ConfigParser()
    ini.read(files["Core/browser/application.ini"])
    if ini["App"]["BuildID"]!=build or ini["App"]["Profile"]!="Vesper/Gecko" or (
        files["Vesper.txt"].read_text().splitlines()[0]!="Vesper Browser "+version):
        raise ValueError("App metadata mismatch")
    old=baseline()
    stable=feed/"stable.v1"
    prior={}
    if stable.exists():
        lines=verify_bytes(stable.read_bytes())
        if lines[1].split()[0]>build:
            raise ValueError("Refusing to replace a newer feed")
        prior={line.split()[-1]:line.split()[0:4] for line in lines[3:]}
    if bootstrap:
        if not previous:raise ValueError("The one-time package needs the verified 0.6.0 application")
        validate_app(previous,old)
        bootstrap.mkdir(parents=True,exist_ok=False)
    (feed/"objects").mkdir(parents=True,exist_ok=True)
    header=[MAGIC,f"{build} {version}",notes_body(notes)]
    total=changed=0
    for i,(name,base) in enumerate(old.items()):
        path=files[name]
        if not 0<path.stat().st_size<=LIMIT:
            raise ValueError("File outside supported size "+name)
        digest=webpayload.file_hash(path)
        payload="-"
        size=0
        # Keep complete objects for all files that can differ from a previous
        # installation, even for users skipping several releases.
        if digest!=base or (name in prior and prior[name][2]!="-"):
            raw=path.read_bytes()
            if sha(raw)!=digest:raise ValueError("Application changed during packaging")
            compressed=gzip.compress(raw,compresslevel=6,mtime=0)
            payload=sha(compressed)
            size=len(compressed)
            for j,part in enumerate(object_parts(payload,size)):
                piece=compressed[j*CHUNK:(j+1)*CHUNK]
                obj=feed/"objects"/part
                if obj.exists():
                    if obj.read_bytes()!=piece:raise ValueError("Object mismatch")
                else:
                    with obj.open("xb") as f:f.write(piece)
            total+=size
            changed+=1
            if bootstrap and digest!=base:
                data=webpayload.delta((previous/name).read_bytes(),raw) if name in OMNIS else raw
                (bootstrap/f"part-{i}.dat").write_bytes(data)
        header.append(f"{digest} {path.stat().st_size} {payload} {size} {name}")
    if total>1024**3:raise ValueError("Update too large")
    body=("\n".join(header)+"\n").encode("ascii")
    manifest=body+sign(key,body).hex().encode("ascii")+b"\n"
    verify_feed(feed,app,manifest)
    if stable.exists() and lines[1].split()[0]==build and stable.read_bytes()!=manifest:
        raise ValueError("This build ID was already published with different files or notes")
    tmp=feed/"stable.v1.part"
    tmp.write_bytes(manifest)
    tmp.replace(stable)
    if bootstrap:
        (bootstrap/"stable.v1").write_bytes(manifest)
        shutil.copyfile(files["Vesper.exe"],bootstrap/"VesperUpdate.exe")
    print(f"{version} ({build}) • {len(files)} checked paths, {changed} available payloads, {total:,} compressed bytes")
    return manifest

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,help="build/application produced by release.py")
    p.add_argument("--key",type=Path,help="private PEM path outside the repository")
    p.add_argument("--verify",action="store_true",help="check the signed feed and its chunks without writing or signing")
    p.add_argument("--out",type=Path,default=ROOT/"updates"/"v2")
    p.add_argument("--notes",type=Path,default=ROOT/"engine/notes.txt")
    p.add_argument("--bootstrap",type=Path,help="optional output folder for the one-time 0.6.0 package")
    p.add_argument("--previous",type=Path,help="pristine 0.6.0 build/application for --bootstrap")
    p.add_argument("--exe",type=Path,help="optional one-time Windows executable")
    args=p.parse_args()
    if args.verify:
        if args.key or args.exe or args.bootstrap or args.previous:p.error("--verify is read-only")
        release,total=verify_feed(args.out,args.app)
        print(f"Verified signed Windows release {release}, {total:,} compressed bytes")
        return
    if not args.app or not args.key:p.error("publishing requires --app and --key")
    if args.exe and not args.bootstrap:p.error("--exe requires --bootstrap")
    make(args.app,args.out,signing_key(args.key),args.notes,args.bootstrap,args.previous)
    if args.exe:
        args.exe.parent.mkdir(exist_ok=True,parents=True)
        subprocess.run([os.environ.get("MAKENSIS","makensis"),"-V2",
            "-DSRC="+str(ROOT),"-DINPUT="+str(args.bootstrap.resolve()),
            "-DOUTPUT="+str(args.exe.resolve()),"-DVER="+(ROOT/"VERSION").read_text().strip(),
            str(ROOT/"installer/upgrade.nsi")],check=True)

if __name__=="__main__":main()
