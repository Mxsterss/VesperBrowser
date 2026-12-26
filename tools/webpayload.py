"""Make a small Windows installer that reconstructs the exact offline build.

Copy only from authenticated Mozilla media or a known earlier installation.
Each file must match this release's manifest before the directory swap. The
omni archives are source-form ZIPs, so unchanged file bodies can be referenced
by offset. Every reconstructed file is checked against the offline manifest.
"""
import hashlib
import json
import io
import re
import shutil
import struct
import zipfile
from pathlib import Path
import omni

LITERAL = 0xffffffff


def span(blob, item):
    if item.compress_type != zipfile.ZIP_STORED:
        raise ValueError(f'Unexpected compressed entry {item.filename}')
    pos = item.header_offset
    if blob[pos:pos+4] != b'PK\x03\x04':
        raise ValueError('Bad header')
    name, fields = struct.unpack_from('<HH', blob, pos+26)
    start = pos + 30 + name + fields
    return start, start + item.file_size


def entries(raw):
    with zipfile.ZipFile(io.BytesIO(omni.standard(raw))) as archive:
        return {item.filename: span(raw, item) for item in archive.infolist()}


def delta(old, new, ranges=None):
    # The installer only understands two bounded operations. Every operation
    # either emits an inline literal or a slice of the old source archive.
    src, dst = entries(old), entries(new)
    segments = []
    pos = 0
    for name, (start, end) in sorted(dst.items(), key=lambda entry: entry[1]):
        if name not in src or end - start < 24:
            continue
        a, b = src[name]
        # If this file was edited in the previous release, there may be no
        # shared source span. Supply its bytes as a literal in that case.
        if ranges is not None and not any(first <= a and b <= last for first,last,_ in ranges):
            continue
        if old[a:b] != new[start:end]:
            continue
        if start > pos:
            segments.append((LITERAL, start-pos, new[pos:start]))
        segments.append((a, b-a, b''))
        pos = end
    if pos < len(new):
        segments.append((LITERAL, len(new)-pos, new[pos:]))
    result = struct.pack('<4sII', b'VSP1', len(new), len(segments)) + b''.join(
        struct.pack('<II', offset, length) + data for offset, length, data in segments)
    if apply(old, result) != new:
        raise ValueError('Reconstruction failed')
    return result


def apply(source, patch):
    magic, length, count = struct.unpack_from('<4sII', patch, 0)
    if magic != b'VSP1' or length > 128*1024*1024 or count > 100000:
        raise ValueError('Invalid payload')
    pos = 12
    data = bytearray()
    for _ in range(count):
        offset, size = struct.unpack_from('<II', patch, pos)
        pos += 8
        if not 0 < size <= length - len(data):
            raise ValueError('Invalid length')
        if offset == LITERAL:
            if pos + size > len(patch):
                raise ValueError('Short literal')
            data.extend(patch[pos:pos+size])
            pos += size
        else:
            if offset+size > len(source):
                raise ValueError('Outside source')
            data.extend(source[offset:offset+size])
    if len(data) != length or pos != len(patch):
        raise ValueError('Wrong output length')
    return bytes(data)


def file_hash(path):
    with open(path,'rb') as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def files(root):
    for path in sorted(root.rglob('*')):
        if path.is_file():
            yield path.relative_to(root).as_posix(), path


def make(original, stage, web, media, metadata):
    plans = []
    upgrade=json.loads((Path(__file__).resolve().parents[1]/'engine/upgrade.json').read_text())
    maps, sources = [], []
    web.mkdir(exist_ok=True)
    (web/'data').mkdir(exist_ok=True)
    (web/'files').mkdir(exist_ok=True)
    for name, path in files(stage):
        if not re.fullmatch(r'[-_a-zA-Z0-9. /+()]+', name):
            raise ValueError(f'Unexpected filename {name}')
        digest = file_hash(path)
        reference, patch = '', ''
        if name.startswith('Core/'):
            src = original / name[5:]
            if name in ('Core/omni.ja', 'Core/browser/omni.ja'):
                reference = 'core/' + name[5:]
                patch = 'browser.dat' if name == 'Core/browser/omni.ja' else 'toolkit.dat'
                old=src.read_bytes()
                index=upgrade[name[5:]]
                if hashlib.sha256(old).hexdigest()!=index['pristine']:
                    raise ValueError('Relocation table is for a different engine')
                if not re.fullmatch('[a-f0-9]{64}', index['previous']) or not 0 < index['length'] < 128<<20:
                    raise ValueError('Bad previous archive metadata')
                var='map'+str(len(sources))
                maps.append('constexpr Mapping '+var+'[] = {')
                prev=0
                for a,b,dest in index['ranges']:
                    if not (prev<=a<b<=len(old) and 0<=dest<=index['length']-(b-a)):
                        raise ValueError('Invalid relocation')
                    maps.append(f'  {{{a}u,{b}u,{dest}u}},')
                    prev=b
                maps.append('};')
                sources.append(f'  {{L"{patch}",{index["length"]}u,"{index["previous"]}",{var}}},')
                (web/'data'/patch).write_bytes(delta(old,path.read_bytes(),index['ranges']))
            elif src.exists() and file_hash(src) == digest:
                reference = 'core/' + name[5:]
        if not reference:
            out = web / 'files' / name
            out.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(path, out)
        # Relative paths come only from the verified release build, never
        # from a response header, a web page or an arbitrary local archive.
        plans.append(f'  {{L"{name}",L"{reference}",L"{patch}",{path.stat().st_size}u,"{digest}"}},')
    if not any('core/xul.dll' in line for line in plans) or sum('.dat"' in line for line in plans)<2:
        raise ValueError('Missing engine components')
    target = metadata["win64"]
    with open(media,'rb') as f:
        offset = f.read(1024*1024).find(b"7z\xbc\xaf'\x1c")
    if offset < 0:
        raise ValueError('Missing self-extracting archive')
    header = [
        '#pragma once',
        f'constexpr unsigned kLength = {target["size"]}u;',
        f'constexpr unsigned kArchiveStart = {offset}u;',
        f'constexpr char kDigest[] = "{target["sha512"]}";',
        f'constexpr wchar_t kFile[] = L"{target["name"]}";',
        'constexpr wchar_t kPath[] = L"/pub/firefox/releases/' + metadata['version'] +
        '/win64/en-US/'+target["name"].replace(' ', '%20')+'";',
        'constexpr Entry kFiles[] = {', *plans, '};', *maps,
        'constexpr Upgrade kSources[] = {', *sources, '};',
    ]
    (web/'plan.h').write_text('\n'.join(header)+'\n')
