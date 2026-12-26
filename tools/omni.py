"""Read and write Gecko's startup-ordered omni archives."""
import io
import struct
import zipfile
from pathlib import Path


def standard(blob):
    # Optimized JAR layout: readahead, central dir, EOCD, file bodies, EOCD.
    if blob[4:8] != b'PK\x01\x02':
        return blob
    end = bytearray(blob[-22:])
    if end[:4] != b'PK\x05\x06' or end[-2:] != b'\0\0':
        raise ValueError('Unexpected Gecko omni format')
    length, start = struct.unpack_from('<II', end, 12)
    if start != 4 or end != blob[4+length:26+length]:
        raise ValueError('Malformed central directory')
    struct.pack_into('<I', end, 16, len(blob)-22)
    return blob[:-22] + blob[4:4+length] + end


def optimize(blob, preload):
    end = bytearray(blob[-22:])
    length, start = struct.unpack_from('<II', end, 12)
    if end[:4] != b'PK\x05\x06' or start + length + 22 != len(blob):
        raise ValueError('Unexpected output ZIP structure')
    extra = 4 + length + 22
    directory = bytearray(blob[start:start+length])
    cursor = 0
    count = 0
    prefetch = extra + start
    while cursor < length:
        if directory[cursor:cursor+4] != b'PK\x01\x02':
            raise ValueError('Unexpected output ZIP record')
        name, fields, comment = struct.unpack_from('<HHH', directory, cursor + 28)
        offset, = struct.unpack_from('<I', directory, cursor + 42)
        if count == preload:
            prefetch = extra + offset
        struct.pack_into('<I', directory, cursor + 42, extra + offset)
        cursor += 46 + name + fields + comment
        count += 1
    struct.pack_into('<I', end, 16, 4)
    return b''.join([struct.pack('<I', prefetch), directory, end, blob[:start], end])


def read(path):
    blob = Path(path).read_bytes()
    prefetch, = struct.unpack_from('<I', blob)
    with zipfile.ZipFile(io.BytesIO(standard(blob))) as z:
        names = z.infolist()
        data = {n.filename: z.read(n) for n in names}
        if len(data) != len(names):
            raise ValueError('Duplicate names in omni archive')
        preload = sum(n.header_offset < prefetch for n in names)
    return data, preload


def write(path, data, preload):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_STORED) as z:
        for name, value in data.items():
            n = zipfile.ZipInfo(name, (2010, 1, 1, 0, 0, 0))
            n.external_attr = 0o100644 << 16
            z.writestr(n, value)
    Path(path).write_bytes(optimize(stream.getvalue(), preload))


if __name__ == '__main__':
    import sys
    for target in sys.argv[1:]:
        data, _ = read(target)
        root = Path(target).parent / 'extracted'
        for name, body in data.items():
            destination = (root / name).resolve()
            if not destination.is_relative_to(root.resolve()):
                raise ValueError(name)
            destination.parent.mkdir(exist_ok=True, parents=True)
            destination.write_bytes(body)
