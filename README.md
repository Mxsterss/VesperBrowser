# Vesper for Windows

Vesper is an independent **Windows x64 browser** built around a quiet tab strip, an expanding address bar and a glass Home page. It uses Gecko 162.0.2, local browser imports, signed Firefox WebExtensions and DuckDuckGo by default. The interface is a fork of Firefox’s browser and toolkit resources. The engine libraries come from Mozilla’s Windows distribution.

## Download 0.6.0

[Windows downloads and SHA-256 checksums](https://github.com/Mxsterss/VesperBrowser/releases/tag/v0.6.0) · [Release checklist and steps for your PC](TODO.md)

| Your current setup | What to run |
| --- | --- |
| Vesper **0.5.1** installed | Close all Vesper windows and run **Vesper-0.6.0-Update-x64.exe** once. The small offline update checks the installation, replaces only changed program files and adds Settings → Updates. |
| First installation | Extract **WebSetup-x64.zip** and open the executable. Setup downloads and verifies about 93 MiB of upstream engine media. The full **Setup-x64.exe** works offline. |
| Vesper 0.6.0 or later | Open **Settings → Updates → Check for updates**. Review the notes and size before downloading. Choose **Restart and update** when ready. |

Open **Vesper Browser** from Start. Keep your existing Windows profile. No uninstall or data reimport is needed when updating a supported Vesper installation. Back up important data with the browser closed before using a preview build.

**Preview status.** Windows may show an unknown publisher because these executables lack Authenticode signatures. Keep Windows security protections enabled. The updater verifies a separate release signature and file hashes. Vesper checks for versions only when you ask. Check regularly for security fixes. Add-ons and security services update independently.

## Changes in 0.6.0

- Fewer idle content processes. In **General**, choose when unused tabs sleep. Pinned tabs, active media and calls, edited forms and private windows are protected from timed sleep.
- A compact bookmarks bar with a current-page indicator and optional titles. Click the padlock for connection details and certificate information.
- **Ctrl+J** or **All downloads** opens the themed manager in a tab. Search, filter, resume supported transfers or clear finished items without deleting files.
- Repeated shortcut launches focus the browser. **Ctrl+N** still opens a second window.
- The manual updater shows signed changes in Settings and on Home once after a successful built-in update. The one-time 0.5.1 patch skips the notes window.

## First use

- In **Settings → Import browser data**, select your closed Vesper, Comet or other Chromium profile. The importer can bring over bookmarks, shortcuts, recent history, open tabs and a list of extension names. It leaves sign-ins in the source profile.
- In **Settings → Extensions**, search the public catalog or choose **uBlock Origin**. Check the author and permissions. The browser uses signed Firefox WebExtensions and cannot load Chrome Web Store packages.
- On Home, click the search field to expand local search controls. DuckDuckGo is the initial provider. The optional clock is off by default. Click **+** to add a shortcut. Right-click a tile to edit it or drag to move it.
- Choose **Glass** in **Settings → Appearance**. Windows 11 22H2 or newer provides the preferred live acrylic effect. Windows controls blur availability. Vesper uses a solid color when it cannot request the effect.
- Choose **Continue where I left off** in **Settings → General** to restore your tabs. **Open the home page** starts fresh, including after an OS restart. Private tabs are never restored.
- Choose **Translate Page** in the menu to use the on-device translator. The first translation needs a language download.
- Use the speaker button for the active tab. It scales individual audio and video players, with native tab mute at zero.

## Source and verification

- [Short Windows guide](docs/Windows.txt)
- [Build from source](docs/Build.md)
- [Publishing signed updates](docs/Updates.md)
- [Implementation and privacy](docs/Design.md)
- [Verification scope and limitations](docs/Verification.md)
- [Third-party notices](engine/NOTICE.txt)

The original Vesper code is MIT-licensed. Mozilla-covered files and changes remain under MPL 2.0. The installed Licenses folder contains the changed Mozilla source files and the upstream source references. Vesper is independent of Mozilla.
