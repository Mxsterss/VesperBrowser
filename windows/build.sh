#!/usr/bin/env bash
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$src/.." && pwd)"
out="$1"
mkdir -p "$out/Core"
out="$(cd "$out" && pwd)"
cxx="${CXX:-x86_64-w64-mingw32-clang++}"
rc="${WINDRES:-x86_64-w64-mingw32-windres}"
version=$(tr -d '\r\n' <"$root/VERSION")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
work=$(mktemp -d)
cleanup_vesper_resources() {
  for f in vesper.ico app.rc version.h update.h app.o; do
    if test -f "$work/$f"; then unlink "$work/$f"; fi
  done
  rmdir "$work"
}
trap cleanup_vesper_resources EXIT
cd "$work"
cp "$root/assets/vesper.ico" "$src/app.rc" .
python3 "$root/tools/update_metadata.py" >update.h
printf '#define VESPER_NUMERIC %s,0\n#define VESPER_VERSION "%s\\0"\n' "${version//./,}" "$version" >version.h
"$rc" -i app.rc -o app.o
flags=(-std=c++20 -DUNICODE -D_UNICODE -D_WIN32_WINNT=0x0A00 -O2 -Wall -Wextra -Wno-missing-field-initializers -Werror -fstack-protector-strong -static -s -Wl,--nxcompat,--dynamicbase,--high-entropy-va,--no-insert-timestamp)
libs=(-lshell32 -lole32 -luuid -lpropsys -lshlwapi -ladvapi32 -luser32)
"$cxx" "${flags[@]}" -mwindows -municode -I. "$src/start.cpp" "$src/update.cpp" app.o -o "$out/Vesper.exe" "${libs[@]}" -lbcrypt
"$cxx" "${flags[@]}" -shared "$src/platform.cpp" -o "$out/Core/VesperPlatform.dll" -ldwmapi "${libs[@]}"
