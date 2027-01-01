# Vesper release checklist

## Windows 0.7.0

[Windows x64 packages and checksums](https://github.com/Mxsterss/VesperBrowser/releases/tag/v0.7.0) · [Test results](docs/Verification.md) · [Update guide](docs/Updates.md)

- [x] Reproduce the extra window on restore and test the OS restart path, regular launch, repeated shortcuts and link handoff.
- [x] Restore ordinary tabs together by default. Keep pinned tabs, histories and the selected tab. Make the previous window layout optional.
- [x] Keep fresh Home startup, explicit new windows and private sessions separate.
- [x] Bring the next close button into place immediately. Animate tab entry, selection, the loading line, shortcut moves and Home search.
- [x] Add an on-demand tab finder to the existing menu and Ctrl+Shift+A. Keep private tabs out of normal results.
- [x] Preview themes in Appearance. Respect reduced motion and pause the Home clock in hidden tabs.
- [x] Keep the original signed feed intact and move new builds to a separate manual update channel.
- [x] Verify the offline upgrade from the original 0.6.0 installer, including rollback, replay protection and data preservation.
- [x] Publish the tagged release and test manual update checks against the public commit.
- [x] [Verify on Windows Server 2025](https://github.com/Mxsterss/VesperBrowser/actions/runs/53058300123) using the published 0.6.0 installer, the 0.7.0 upgrade and the registration Windows stored for the browser.
- [x] [Run ten competing launch sequences](https://github.com/Mxsterss/VesperBrowser/actions/runs/53059316768) and restore 24 pages from three windows. Check that the selected site alone loads, with bookmarks, navigation histories and pins preserved.

### Updating your PC

1. Confirm Vesper 0.6.0 for Windows x64. If using 0.5.1, apply the [0.6.0 patch](https://github.com/Mxsterss/VesperBrowser/releases/tag/v0.6.0) first.
2. Finish transfers, close Vesper and keep a backup of important files and profiles. Run **Vesper-0.7.0-Update-x64.exe** once without uninstalling.
3. Launch Vesper from your usual shortcut. In Settings → General, leave **Keep separate windows** off if you want one restored window.
4. Save your regular tabs and restart Windows. Verify that only one ordinary Vesper window comes back. Check pins, bookmarks and extensions.
5. For future releases, choose **Settings → Updates → Check for updates**.

A real PC reboot and hardware-specific DWM glass still need confirmation on a Windows desktop. Tests exercised the Windows executables on a Windows Server 2025 virtual machine and under Wine.

## iPhone and iPad preview

[Screenshots and project](https://github.com/Mxsterss/VesperBrowser/tree/ios/vesper) · [Device build and tests](https://github.com/Mxsterss/VesperBrowser/actions/runs/53057989746)

- [x] Build Vesper for iOS and iPadOS 17 and later using SwiftUI and WebKit. Include DuckDuckGo, an expanding address bar, Home shortcuts, private tabs, bookmarks, downloads, themes and optional tab restoration.
- [x] Test navigation, Find, downloads, private history, both launch preferences and the phone and tablet layouts in the simulators. Review the captured screens.
- [x] Verify the unsigned arm64 IPA for 0.1.0 build 2, its SHA-256 checksum and its matching debug symbols.

The IPA requires Apple signing and provisioning before installation. Physical device testing remains open. Mobile browsing data stays separate from Windows.

## 0.6.0 archive

The links and checklist below refer to the earlier 0.6.0 release.


[One-time update from 0.5.1](https://raw.githubusercontent.com/Mxsterss/VesperBrowser/ccada90f45ee30a5bfc7b092d4757a8601025c16/0.6.0/Vesper-0.6.0-Update-x64.zip) · [All Windows downloads](https://github.com/Mxsterss/VesperBrowser/releases/tag/v0.6.0) · [Source](https://github.com/Mxsterss/VesperBrowser)

[Download the interactive checklist (ZIP, 1.8 MiB)](https://raw.githubusercontent.com/Mxsterss/VesperBrowser/81c14521a74e75bfb2a71ffdbb75ac5572b9f42e/0.6.0/Vesper-0.6.0-Checklist.zip). Extract the files and open **Vesper-Checklist.html**. It includes expandable results, a Settings recording, screenshots and five local checkboxes. The file works offline and saves the check marks in your current browser when local storage is available.

## Release checklist · 10 of 10 complete

- [x] **Diagnose and reduce memory use.** Three idle processes accounted for about 110 MiB before any site loaded. Removed preallocation and limited the per-site process pool. Site isolation stays on. Under General, inactive tabs can sleep after 45 minutes by default. Choose Never to disable timed sleep.
- [x] **Clean up the bookmarks bar.** Start the first icon 15 pixels from the left, space icons 40 pixels apart at 100% scale, and show distinct hover and current-page states. Keep folders and optional titles.
- [x] **Simplify the address bar.** Align the lock and star, reduce the connection panel and remove the pop-out tab control. Keep warnings, tracking controls and certificate details.
- [x] **Replace the downloads interface.** Use the selected theme for the toolbar panel and full manager. All downloads and Ctrl+J open or reuse a tab with search, filters and transfer controls. Clearing history keeps files on disk.
- [x] **Fix duplicate windows.** Four simultaneous launches produced one window. External links opened in a tab and Ctrl+N still created another window.
- [x] **Provide an offline patch for 0.5.1.** Replace 7 of 75 program files. Keep profiles, passwords, extensions, settings, history and downloads. No patch notes on this upgrade.
- [x] **Add manual GitHub updates.** Only check on request. Offer an update when a push to main includes a newer signed build. Transfer only changed files, then wait for approval to restart. Handle temporary network failures, rollback and interrupted installation.
- [x] **Polish Settings and release notes.** Animate progress, restore ordinary tabs and show notes once on Home after a built-in update.
- [x] **Prepare the public project.** Publish reviewed source and public verification material with a clean history. Keep private data and signing credentials outside GitHub.
- [x] **Verify the Windows packages.** Test the one-time patch, both installers and a live GitHub update. Rebuild from the public source ZIP and compare all 75 program files. Run 36 automated checks.

## On your Windows PC · still to do

These boxes are for the installation on your own PC. Testing used disposable profiles with the Windows executables under Wine.

- [ ] Confirm you have Vesper 0.5.1 for Windows x64. Save your work and close every Vesper window. Back up **%APPDATA%\Vesper\Gecko** and any important downloaded files.
- [ ] Extract the update ZIP and run **Vesper-0.6.0-Update-x64.exe** once. Choose **Update**, then **Finish**. Keep your existing installation.
- [ ] Open Vesper normally. Check your profile, saved passwords, extensions, bookmarks, history, search entries, downloads and startup choice.
- [ ] Check native Windows glass, a normal Google sign-in, tab audio and Task Manager memory with your usual sites.
- [ ] Open **Settings → Updates → Check for updates**. Future releases need a signed build on GitHub. No automatic Vesper version checks run.

## Earlier requirements to keep

- **Window and glass.** Windows x64 installer, Vesper branding in Start and Alt+Tab, one draggable title bar, clean edges and tabs across the top. Support live Windows blur where available. Keep text and websites opaque.
- **First launch and Home.** Start on black with a tiny logo before the full-length, fullscreen introduction. Use a neutral theme, expanding search, DuckDuckGo, editable shortcuts and an optional clock. Leave out purple gradients and assistant controls.
- **Sites and extensions.** Support normal in-tab web sign-in, Firefox-compatible extensions including uBlock Origin, a custom extension panel, on-device translation and local import from Comet and other Chromium browsers.
- **Tabs and navigation.** Show site icons and domains at rest, full URLs when editing and smooth progress inside the address field. Animate new tabs and close gaps promptly. Put All tabs in the menu and hide the floating video button by default.
- **Control and privacy.** Give the current tab a volume slider for audio and video. Offer a dedicated Settings tab, privacy protections, themes and a choice between Home and session restore on startup, including after a PC restart.

The Firefox-based version uses signed Firefox WebExtensions. Chrome Web Store packages and Chromium sign-in sessions do not transfer directly. Updating an existing Vesper profile uses the same profile and requires no import.

## Evidence and limits

| Workload | 0.5.1 | 0.6.0 | Reduction |
| --- | ---: | ---: | ---: |
| Three loaded tabs | 926.1 MiB | 843.0 MiB | 9.0% |
| Sixteen loaded tabs | 1,469.6 MiB | 1,223.9 MiB | 16.7% |

These are medians of three matched Windows-on-Wine tests using Gecko memory reports. Windows Task Manager can differ. With the idle interval simulated, 15 of 16 pages slept and memory fell from 1,193.9 to 697.5 MiB. A sleeping tab reloaded when selected.

All 678 test profile, cache and download files matched before and after patching, before the next start. A synthetic login, bookmark, visit, search entry, theme and uBlock Origin remained available on launch. These results describe the disposable test installation only.

Windows may show an unknown publisher warning because the executables lack Authenticode signatures. The built-in updater separately checks release signatures and SHA-256 file hashes. Keep Windows security protections enabled.

[Verification details](https://github.com/Mxsterss/VesperBrowser/blob/main/docs/Verification.md) · [How updates work](https://github.com/Mxsterss/VesperBrowser/blob/main/docs/Updates.md)
