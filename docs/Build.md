# Building the Windows x64 release

This source distribution builds the Vesper Windows application, native bridge, web installer, offline installer and a pair of modified Gecko resource archives. It uses precompiled Mozilla engine libraries. The installed browser does not need Node, Python, Wine or a development SDK.

## Build tools

The tested build host runs Bash and Python 3.12.14. A case-sensitive file system and about 3 GiB of working space are recommended.

| Tool | Tested version or requirement |
| --- | --- |
| Python | 3.12.14 and cryptography 50.0.0 for signing, checking the feed and running publisher tests |
| Node.js and npm | Node 24.22.3 and the supplied lockfile |
| LLVM-MinGW | Clang 23.1.8, x86_64 Windows target, C++20 with static libc++ and windres |
| 7-Zip | 25.01 command line, including 7z and Windows SFX extraction |
| NSIS | 3.13-1 with the amd64-unicode target, MUI2, System and standard headers |

Put the toolchain on PATH. The default executable names are `x86_64-w64-mingw32-clang`, `x86_64-w64-mingw32-clang++`, `x86_64-w64-mingw32-windres`, `7z` and `makensis`. Set CC, CXX, WINDRES, VESPER_7Z and MAKENSIS respectively to override them. An unpacked NSIS toolchain may also need NSISDIR set to its data folder. Check for the amd64-unicode target if using an older system package.

Run from the root of the extracted Vesper source tree.

```sh
python3 -m pip install "cryptography==50.0.0"
npm ci --ignore-scripts --no-audit --no-fund
node --test tests/*.test.mjs
python3 -m unittest discover -s tests
python3 -u tools/release.py --step all --cache cache --work build --out release
```

The build verifies its inputs. Use an empty work folder for each new build. Reuse the cache to avoid downloading the same release. The output folder contains the two Windows installers, a ZIP of WebSetup and its guides, a source ZIP and Application-SHA256.txt. The manifest covers installed application files. The locally generated NSIS uninstaller and user profile are separate.

## Verify the inputs

The pinned Windows archive is the official en-US x64 release for Firefox 162.0.2. The release builder checks the SHA-512 digest, file size, launcher SHA-256 digest and build ID. The web installer helper also needs the public domain LZMA SDK 26.06, pinned by SHA-256 in tools/release.py.

The signature of the upstream checksum list was checked for this release. For independent verification, validate Mozilla's release signing key fingerprint through an authoritative source before trusting it. Use a separate GnuPG keyring for downloaded public keys.

```sh
mkdir -p cache
mkdir -m 700 cache/verification
export GNUPGHOME="$PWD/cache/verification"
base=https://archive.mozilla.org/pub/firefox/releases/162.0.2
curl -fLSs "$base/KEY" -o cache/KEY
curl -fLSs "$base/SHA512SUMS" -o cache/SHA512SUMS
curl -fLSs "$base/SHA512SUMS.asc" -o cache/SHA512SUMS.asc
gpg --show-keys --with-fingerprint cache/KEY
gpg --batch --import cache/KEY
gpg --batch --status-fd=1 --verify cache/SHA512SUMS.asc cache/SHA512SUMS
grep -F '  win64/en-US/Firefox Setup 162.0.2.exe' cache/SHA512SUMS
sha512sum 'cache/Firefox%20Setup%20162.0.2.exe'
```

The verified signing subkey was `827E658608679618CD349F93678E455D76767AA3` under the Mozilla release primary key `14F26682D0916CDD81E37B6D61B7B526D98F0353`. This authenticates Mozilla’s checksum list. It does not sign Vesper's modified application or installers.

## Individual stages

- `--step prepare` constructs the installed application tree, manifest, native code and web payload. It refuses to overwrite an existing application tree.
- `--step online` produces WebSetup. It needs a completed prepare stage with web support.
- `--step bundled` produces the published self-contained offline installer. It packages the original pinned engine media, the verified extraction helper and Vesper's application changes. The helper requires the embedded media and never attempts a download in this mode. Use the same work folder and cache as prepare.
- `--step offline` is the larger alternative for builds without the web helper. It packages the entire application tree using NSIS. It produces the same installed files and uses the same output filename as bundled, so use separate output directories to keep both.
- `--step all` produces WebSetup and the bundled offline installer along with the source archive and application checksums.
- `--step source` produces only the source ZIP.
- `--no-web` skips the LZMA SDK and web installer. It still produces the complete offline application.
- `--no-download` requires the cache to be populated. Expected names are `Firefox%20Setup%20162.0.2.exe` and `lzma2606.7z`. The user-facing WebSetup instead recognizes the normal decoded archive filename beside its executable.

Compare full builds by comparing the application manifests, then verify the files against that manifest. NSIS package timestamps can differ between builds.

```sh
(cd build/application && sha256sum --quiet -c ../Application-SHA256.txt)
```

## Updating an existing installation

The small installer can reuse files from an intact Vesper 0.6.0 installation. Its reconstruction data comes from the signed upstream release media and the previous application's two checked resource archives. The table in `engine/upgrade.json` contains byte offsets, lengths and digests. Normal builds use this checked-in table and need no copy of 0.6.0.

To reproduce the table from the extracted upstream `core` directory and the previous release, run the following at the project root.

```sh
python3 tools/upgrade_index.py path/to/pristine/core path/to/0.6.0/application \
  path/to/0.6.0/Application-SHA256.txt > build/rebuilt-upgrade.json
cmp build/rebuilt-upgrade.json engine/upgrade.json
```

WebSetup verifies the files it reconstructs before it replaces an installation. If the local input cannot be used, it can read the original runtime installer next to WebSetup or download that exact version. It checks the media against the pinned size and SHA-512. The larger offline installer includes the entire application.

## Maintenance

Increment `appBuildID` in `engine/release.json` and the matching `BuildID` in `engine/application.ini` for each public build, including builds that use the same Gecko version. Gecko uses the application ID and build metadata when deciding whether it may reuse cached interface scripts. Leave the upstream `buildID` tied to the verified engine.

Review the tagged source and signed release manifests before moving to another engine. Update engine/release.json, engine/application.ini, upstream URLs and the displayed versions together. Review all source transformations and rerun the browser and installer tests. A missing source anchor, changed resource or different binary layout requires deliberate review. Use the [manual update publisher](Updates.md) to sign and publish an application build. Keep the private key outside the checkout. Upstream installers cannot upgrade this application in place.

See [verification](Verification.md) for the release checks and [notices](../engine/NOTICE.txt) for licensing and the upstream source locations.
