#!/usr/bin/env bash
# Igor Pavlov's public-domain LZMA SDK, decoder only.
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
sdk=$(realpath "$1")
out=$(realpath "$2")
cd "$out"
cc="${CC:-x86_64-w64-mingw32-clang}"
cxx="${CXX:-x86_64-w64-mingw32-clang++}"
flags=(-DUNICODE -D_UNICODE -D_WIN32_WINNT=0x0A00 -O2 -fstack-protector-strong -DZ7_EXTRACT_ONLY -DZ7_PPMD_SUPPORT)
mkdir -p objects data
objects=()
for name in Bcj2 Bra Bra86 BraIA64 CpuArch Delta Lzma2Dec LzmaDec Ppmd7 Ppmd7Dec 7zCrc 7zCrcOpt 7zAlloc 7zArcIn 7zBuf 7zBuf2 7zDec 7zStream; do
    obj="objects/$name.o"
    "$cc" "${flags[@]}" -c "$sdk/$name.c" -o "$obj"
    objects+=("$obj")
done
"$cxx" "${flags[@]}" -I"$sdk" -I"$out" -Werror -Wall -Wextra -Wno-missing-field-initializers -std=c++20 \
    -mwindows -municode -static -s -Wl,--nxcompat,--dynamicbase,--high-entropy-va,--no-insert-timestamp \
    "$src/prepare.cpp" "${objects[@]}" -o data/Prepare.exe -lwinhttp -lbcrypt -lshell32 -lshlwapi
