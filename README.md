# Vesper for Windows

Vesper is an independent **Windows x64 browser** built around a quiet tab strip, an expanding address bar and a glass Home page. It uses Gecko 162.0.2, local browser imports, signed Firefox WebExtensions and DuckDuckGo by default. The interface is a fork of Firefox’s browser and toolkit resources. The engine libraries come from Mozilla’s Windows distribution.

## Download 0.7.0

[Windows downloads and SHA-256 checksums](https://github.com/Mxsterss/VesperBrowser/releases/tag/v0.7.0) · [Release checklist and steps for your PC](TODO.md)

| Your current setup | What to run |
| --- | --- |
| Vesper **0.6.0** installed | Close all windows. Run **Vesper-0.7.0-Update-x64.exe** once under the Windows account that installed Vesper. The offline upgrade checks your existing app, replaces changed program files and installs the new publisher key. |
| Vesper **0.5.1** installed | Apply the [0.6.0 offline patch](https://github.com/Mxsterss/VesperBrowser/releases/tag/v0.6.0) first, then the 0.7.0 patch. |
| First installation | Extract **WebSetup-x64.zip** and open the executable. Setup downloads and verifies about 93 MiB of upstream engine media. The full **Setup-x64.exe** works offline. |
| Vesper 0.7.0 or later | Open **Settings → Updates → Check for updates**. Review the notes and size before downloading. Choose **Restart and update** when ready. |

Open **Vesper Browser** from Start. Keep your existing Windows profile. No uninstall or data reimport is needed when updating a supported Vesper installation. Back up important data with the browser closed before using a preview build.

**Preview status.** Windows may show an unknown publisher because these executables lack Authenticode signatures. Keep Windows security protections enabled. The updater verifies a separate release signature and file hashes. Vesper checks for versions only when you ask. Check regularly for security fixes. Add-ons and security services update independently.

## Changes in 0.7.0

- Session restore now brings regular tabs back in one window by default, including after a PC restart. A redundant, empty Home window no longer reappears. Choose **General → Continue where I left off → Keep separate windows** to restore your original layout. **Ctrl+N** still opens another window.
- Plain launches bring an existing window forward, including from the taskbar. Opening a link and requesting a private window remain separate commands.
- Press **Ctrl+Shift+A** to find tabs across windows. Search titles, sites and group names or filter by pinned, audio and sleeping tabs. Use the arrow keys and Enter to switch. Normal and private tabs stay separate.
- The loading line runs inside the address field. Tab opening, selection, Home search and shortcut rearrangement have new transitions. **Appearance** has interactive theme previews and a **Reduce motion** setting.
- The full-screen introduction now waits for the first window on slower devices. Escape or Skip setup returns to normal browsing.
- The manual updater now uses a new signing key. **0.6.0 requires the one-time offline upgrade.** The old update feed remains frozen at 0.6.0. Future signed updates show changes in Settings and on Home once. The manual offline upgrade skips the Home dialog.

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
