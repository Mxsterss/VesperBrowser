# Vesper updates on Windows

## Using the updater

**Moving from 0.6.0**. Back up important data with Vesper closed. Exit every window and run the one-time **Vesper-0.7.0-Update-x64.exe** under the Windows account that installed Vesper. This small offline patch verifies the exact 0.6.0 installation and updates the application in place. Launch normally from Start. You can remove the downloaded patch after success. It adds no service, startup item, scheduled task or second installation. It does not open release notes on Home.

**Key transition.** The 0.6.0 client continues to check the original signed `updates/stable.v1` at 0.6.0. It cannot verify the new publisher. Use the offline upgrade on that version and verify its SHA-256 against the published release. Both the upgrade and the fresh 0.7.0 installer contain the new public key. From 0.7.0, Settings checks `updates/v2/stable.v1`. Leave the old feed intact.

**Future releases**. In **Settings → Updates**, choose **Check for updates**. Review the version, signed changes, file count and transfer size. Choose **Download update**. Save work, finish or pause downloads and close private windows before **Restart and update**. If you choose Discard or quit normally, check again later to download a fresh copy. After a successful built-in update Vesper opens the signed notes on Home once. The update restart requests one restoration of the normal session. Your regular startup preference is preserved.

The app never polls GitHub on a timer, at startup, when opening Settings or in a background service. Check regularly for browser security fixes. Opening the repository link is ordinary web navigation. Add-on, security list and translation downloads are separate from browser updates.

## What changes

- The supported target is the registered per-user Windows x64 installation under `%LOCALAPPDATA%\Programs\Vesper Browser`. Both the installed helper and the manifest parser use the fixed 75-path application list in `engine/baseline.sha256`. No profile paths come from GitHub. Only files with a different SHA-256 are staged and replaced.
- Browser data lives separately under `%APPDATA%\Vesper\Gecko` and `%LOCALAPPDATA%\Vesper\Gecko`. The native worker never opens those directories or the user's Downloads folder. Normal browsing, restoring a session and starting a newer Gecko build can update profile files in the usual way.
- The one-time patch verifies the 0.6.0 baseline. It reconstructs changed resource archives locally from authenticated bytes. The built-in path retrieves only changed program files as complete compressed objects. A file such as `omni.ja` is a program archive, so changing one component can require the entire archive.
- Updates require the Windows app layout to stay compatible. A future addition, removal or rename of a program file requires a reviewed migration to a new allowlist. A stale, incomplete, older, incorrect or unsigned feed never authorizes installing a checkout as code.

## How a release is trusted

A manual check resolves the head of [main](https://github.com/Mxsterss/VesperBrowser/tree/main) through the GitHub commits API. Every subsequent URL for that check uses the same immutable commit. Vesper requests only public files, omitting cookies and referrers. GitHub sees ordinary network metadata. Neither the installed file inventory nor profile content is sent. Source-only pushes with no newer signed release leave the installed build in place.

Settings verifies a P-256 / SHA-256 signature against the public key compiled into the app, checks the target build ID and hashes the local program files. Each compressed object is split into chunks of at most 4 MiB. The client verifies compressed size and hash, decompressed size and hash and the bytes written to staging. A temporary network failure can retry the current request up to four times during that manual operation. Cancel interrupts the retry delay. Rate limits, size violations and invalid signatures stop the operation. Signed notes are bounded plain text. A separate Windows CNG check in the native worker verifies the manifest and every installed or staged program file again. This release signature does not provide Microsoft Authenticode identity for a downloaded executable. Get the initial package from a trusted source and compare checksums.

The native worker requires a verified parent, an approved quit and exit of the browser before it changes any installed files. It rejects reparse points in the target tree, checks file names against its compiled list and preserves unrelated files. It stages changes and backups beside the app, publishes a local commit marker and replaces the launcher first. A write error attempts to restore the original files. After interruption a current launcher can finish a marked transaction using verified staged files without a network request. After an interruption on the very first patch, rerun the patch if the old launcher is still installed. Leave the transaction folder intact. If verification continues to fail, keep your backups, close Vesper and seek a verified repair build.

## Publishing from a trusted checkout

Run on the [build host](Build.md). Keep an offline backup of the **private signing key outside the repository**. It is never needed to browse, check for updates, rebuild the app or verify a release. Never put it in a profile, log, source archive, release artifact or Git history. Do not pass its contents on the command line. If the key is lost or exposed, distribute a new trust anchor through a separate trusted installation path.

1. Start with an up-to-date clean checkout of main including the previous `updates/v2` folder. Review source changes. Bump `VERSION`, package metadata and the user-facing notices. Increase the 14-digit UTC `appBuildID` in `engine/release.json` and `BuildID` in `engine/application.ini`. Keep the engine build ID tied to the actual runtime.
2. Write `engine/notes.txt` with one title of at most 85 characters and one to eight concise lines up to 256 characters each. Use plain text. Build and test into a clean work directory.
3. Sign locally, verify the staged app and feed, then inspect the changes. The publisher expects Python cryptography with deterministic ECDSA support.

```sh
python3 tools/release.py --step prepare --work build --cache cache --out release
python3 tests/verify_installation.py build/application build/Application-SHA256.txt
python3 tools/publish.py --app build/application --key "$VESPER_KEY_FILE" --out updates/v2
python3 tools/publish.py --verify --out updates/v2 --app build/application
VESPER_TEST_FEED=updates/v2/stable.v1 node --test tests/*.test.mjs
python3 -m unittest discover -s tests
git status --short
```

4. Commit the reviewed source, signed `updates/v2/stable.v1` and corresponding `updates/v2/objects/*.vup` to the same push on main. Verify the public feed from a clean checkout and test a manual update from the previous version. A commit alone cannot authorize new executable code. Do not reuse a published build number.
5. Keep the old manifest available to the publisher when preparing a new one. It ensures users can skip versions and still receive an object for files that later revert to the original baseline. Wholly unreferenced objects can be removed in the new commit after verification. Prior commit URLs remain pinned for users already downloading.

To reproduce the single 0.6.0 migration package, add these arguments to the signing command for the 0.7.0 release. A pristine previous application and the matching private key are required.

```sh
--previous /path/to/0.6.0/application --bootstrap build/one-time \
--exe release/Vesper-0.7.0-Update-x64.exe
```

Independent forks should set their own repository in `tools/update_metadata.py`, generate a dedicated P-256 signing key outside the checkout and replace `engine/update-public.hex` with its uncompressed SEC1 public point encoded as lowercase hex before building their first installer. A different public key cannot update existing installations of this distribution.
