# Vesper 0.7.0 Windows preview checks

Windows x64, en-US, Vesper build 20261231225703, Gecko 162.0.2. Tests ran on a fresh Windows Server 2025 virtual machine and separate Wine installations. All profiles, downloads and test sites were disposable. The restart tests replay the registered command. No physical Windows computer was rebooted. Native DWM, battery saver, Windows Hello, taskbar grouping and restart behavior still need confirmation on target hardware.

## Native Windows upgrade and restart

The [Windows test](https://github.com/Mxsterss/VesperBrowser/actions/runs/53058300123) fetched the public 0.6.0 installer, 0.7.0 update ZIP and file manifest from the pinned download commit. It verified their SHA-256 digests and used the shipped executables. The [test source](https://github.com/Mxsterss/VesperBrowser/blob/4850bd9b2c898a0e48e242b848d2d35b796294a3/tests/native_windows.py) runs only on a fresh hosted runner.

- A single Start shortcut restored two regular windows in 0.6.0. After the offline upgrade it restored both sites and the pinned tab in one visible window.
- The updater refused an in-use installation and rejected a second application of the same patch. Exactly eight program files changed. The 144 test files in the profile, cache and Downloads kept their bytes, file IDs, sizes and modification times. The final installation matched all 75 entries in the release manifest. The test included placeholder sensitive files in an unregistered profile.
- The test read the command from Windows using GetApplicationRestartSettings, checked its application path and restart flags, then passed the exact command to Vesper. The browser reported an OS restart. Win32 enumeration and the browser both counted one regular window even with three additional launches. Home-only mode returned a working search field. Creating an explicit private window or opting into separate windows still worked.

### Competing launches and larger sessions

The [extended Windows run](https://github.com/Mxsterss/VesperBrowser/actions/runs/53059316768) repeated the published upgrade with a real bookmark and two tabs containing active navigation histories. WebDriver clicked each fixture before navigating away, so Gecko included both entries in normal Back navigation. Both Back and Forward returned the expected pages after upgrading. The [extended test source](https://github.com/Mxsterss/VesperBrowser/blob/ae418db0ff7b6e25610c0fdcc56f3dbfc4598fe7/tests/native_windows.py) records the inputs and assertions.

- Ten additional cycles saved a fresh, extra Home window on each pass. The Windows restart, login and launcher commands competed in different orders, with delays from zero to 1,600 milliseconds. All ten produced one visible regular window. Both pages and the pin survived every cycle. The test did not create an actual login item.
- A larger session held 24 pages and three pins in three windows. Each loopback page rendered 400 sections and allocated 2 MiB of initialized data. With HTTP caching disabled for these documents, the server saw a request for just the selected page after restart. All 24 addresses and all pins were present. Opening the tab finder showed 23 sleeping tabs and made no page requests. Selecting one loaded that document, leaving 22 asleep.
- In this run Gecko accounted for **874 MiB** with the 24 pages loaded across three windows and **414 MiB** immediately after restoring them to one window. These are two states of the same version on the same VM. The measurement combines changes in active pages and window count. It uses Gecko's allocated heap and explicit non-heap reports. Windows Task Manager uses different accounting.

## What was reproduced

The 0.6.0 launcher handled repeated shortcut clicks, but the raw engine activation path could still open a second normal window. More importantly, one Start shortcut relaunched two windows when both had been saved by the last session. This reproduced with two empty Home windows. Testing only repeated shortcut clicks missed that case.

## Results

| Area | Observed behavior |
| --- | --- |
| Automatic restore | Two saved Home windows restore to one Home. A second fixture had two different pages with two history entries each, one pinned. With the default layout those became one window with both histories, the selected page and the pin. The layout switch allowed both windows back. |
| Windows restart request | The same two-window fixture produced one ordinary window with both pages and the pin in Continue mode. Home mode opened one Home tab even with both resume-once and OS-restart flags set. |
| Activation | The launcher restored a minimized window. Direct engine activation, restart handoff and a burst of four launches left one normal window. A link opened in another tab. Ctrl+N and an explicit private-window request opened the requested windows. |
| First launch | On a slow cold start, a previous nine-second timer could cancel setup before the window was ready, leaving Home in fullscreen. Setup now waits for Gecko startup. The slow first launch reached the full introduction, and Skip setup restored the ordinary window. |
| Motion | Rapid stationary clicks hit consecutive close buttons. The tab strip test includes an overflowing 24-tab strip, twelve interrupted openings, middle click, keyboard actions and reduced motion. The in-field loading line advanced monotonically during a delayed response, completed and faded. The active-tab audio panel stayed in place. |
| Interaction | Tested the tab finder from All tabs and Ctrl+Shift+A, keyboard switching across windows, a sleeping pinned tab, cached favicons and dismissing the palette. Tested shortcut reordering with the keyboard, editable full addresses, navigation, site information and clipboard behavior. |
| Bookmarks and downloads | Four bookmark icons began at x=15, 55, 95 and 135 at 100% scale. The download manager reused its tab, supported filtering and fit all eight themes. |
| Build | Python checked 75 application files, 25 modified or added toolkit entries and 137 browser entries. 30 Node tests including the signed feed and 17 Python tests passed. |
| Offline patch | Installed the published 0.6.0 offline package and verified the original 75 files. The new patch rejected an active app and a changed baseline. Locking the last replacement caused rollback to the original files and file IDs. After unlocking, 8 of 75 program files changed. The other 67, the uninstaller and an unrelated test file retained contents, dates and file IDs. No Home notes receipt was created. Replay was refused. |
| Data | Compared SHA-256, byte length, modification time and file ID before launching again. All 403 files under the two Vesper data roots and the test Downloads folder matched on the release build. This included a real disposable browser profile with history, a bookmark, settings and a two-window session, plus an unregistered synthetic profile with placeholder extension, password-store and other files. No personal data or real credentials were used. |
| Installer | A bundled install, WebSetup with verified local engine media, the upgrade and a clean rebuild from the published source ZIP all matched the 75-file manifest. |
| Public downloads | Downloaded the eight files from the [release package commit](https://github.com/Mxsterss/VesperBrowser/tree/724dc753c5a4dbb59a918bc2b42e03f8a94e063b/0.7.0) and compared SHA-256. Retrieved both signed feeds and all 15 v2 parts. Verified the new signature, file list, content and hashes. |
| Live update check | Launched the upgraded copy from its existing Start shortcut. Settings → Updates stayed idle until a click on Check for updates. The app returned “You’re up to date”, displayed the 0.7.0 notes and identified [the signed release’s Git commit](https://github.com/Mxsterss/VesperBrowser/commit/9a781df94642771de1940702f5419be8ec9838e3). |

Use the test setup at the end of this document. The new checks in `tests/desktop_entry.py` and `tests/restore_windows.py` take the absolute path to the test launcher inside a disposable Wine prefix. Run `tests/home_interaction.py` on a single Home page with the original five shortcuts. Never expose a privileged automation endpoint on a real browsing profile.

The 0.6.0 feed is preserved. Its old publisher pin cannot authenticate a different key. The offline upgrade and fresh installs include the 0.7.0 publisher pin. New checks use a separate signed manifest under `updates/v2`. Changes to the browser or host machine can affect timings. Results for earlier versions below are historical.


### Additional Wine restart checks

The published build was also tested from a new Wine 11.0 installation. Its full restore sequence passed, including repeated launches, preserved layouts, simulated OS restart and Home-only startup. Three cold replays of the same Home-only test profile opened one Home tab with a working search input.

Some independent runs under Wine 12.0-rc3 timed out before the test driver connected, once with an empty content area. The cause was not isolated. A separate input failure after minimizing was traced to the test desktop drawing its own caption over the tab strip. The launcher test now verifies focus inside the address field before sending Ctrl+N. These tests do not establish native Windows performance or rule out a startup stall on a different PC.

# Vesper 0.6.0 Windows preview checks

The release targets Windows x64, en-US, Gecko 162.0.2, engine build 20261218144139, Vesper build 20261226233803. The tests ran the Windows executables under Wine 12 on an isolated Linux desktop. They used generated test data, loopback sites and public sites. No personal browser profile was used.

## Memory

The benchmark compared 0.5.1 and the 0.6.0 memory changes on the same test machine. The two builds used the same Gecko release, matched disposable profiles, one maximized 1540 × 962 window at 100% scale and the same sequence of local pages. Each page rendered 400 sections and held 2 MiB of initialized bytes. No forced GC or simulated memory pressure was used.

| Workload | 0.5.1 MiB | 0.6.0 MiB | Reduction |
| --- | ---: | ---: | ---: |
| Home | 770.8 | 686.1 | 11.0% |
| Three fully loaded tabs | 926.1 | 843.0 | 9.0% |
| Sixteen fully loaded tabs across six hosts | 1,469.6 | 1,223.9 | 16.7% |
| One page after closing fifteen | 822.7 | 744.0 | 9.6% |

Figures are the medians of three runs per build, summing Gecko's allocated heap and explicit non-heap memory reports across processes. These are browser accounting figures. Windows Task Manager includes different costs. Real usage depends on the sites, extensions, GPU, machine and browsing behavior. The results quantify an improvement over Vesper 0.5.1 only.

- Process reports in 0.5.1 showed three preallocated content processes consuming about 110 MiB combined. They were present on Home before any sites loaded. Ordinary process preallocation is disabled in 0.6.0.
- In the sixteen-tab workload, the number of isolated web content processes fell from sixteen to twelve with all tabs still loaded. Site isolation stayed on. A separate single-site run measured 986.0 versus 831.6 MiB with sixteen fully loaded tabs and four versus two web content processes.
- In one 0.6.0 run, advancing the idle-time argument by two hours put fifteen eligible tabs to sleep. All sixteen tabs remained listed. Reported memory went from 1,193.9 to 697.5 MiB. Selecting a sleeping tab reloaded it.
- Separate checks exercised a real typed draft, the Never setting, current and pinned tabs, and simulated tab flags for sharing, sound, Picture-in-Picture and unload opt-out. Tests of those flags do not establish behavior with every conferencing service or custom editor.

## Interface and startup

| Area | Observed result |
| --- | --- |
| Bookmarks | At 100% scale, the first icon began at x=15. Adjacent icons were 40 pixels apart. Tested current-page and hover styling, folder names, optional labels and light mode. |
| Address bar | The lock and star occupy evenly spaced targets. Opened connection details and certificate information. Checked the hidden pop-out controls. |
| Downloads | Opened the manager in a tab and reused that tab. Exercised search, filters, all eight palettes, real range pause and resume, private list separation, persisted history and clearing history with file hashes unchanged. |
| Launch | Reproduced a duplicate window on 0.5.1. Four simultaneous plain launches of 0.6.0 and a later ordinary launch left one window. An external link opened in a tab. Ctrl+N created a new window. Also tested an explicit private launch. |

## Updates and integrity

- Verified all 75 program files, including 25 changed or added toolkit resources and 131 browser resources. Seventeen Python tests and nineteen JavaScript tests passed with a signed feed.
- A clean rebuild from the source ZIP reproduced all 75 application files byte for byte. The self-contained installer and a fresh WebSetup install ran without a pre-existing application folder. WebSetup also upgraded an intact 0.5.1 application tree. In all three tests, every program hash matched and all 678 synthetic data files were unchanged before browser launch.
- The one-time updater refused an active installation and an already applied update. A lock on the last changed file triggered rollback. The original files and timestamps were intact. After the lock was released the 0.5.1 → 0.6.0 update changed seven application files. The other 68, the existing uninstaller and an unrelated test file retained their hashes, file identities and modification timestamps.
- All 678 test profile, cache and download files had the same bytes and modification times immediately before and after patching, before starting the browser. On launch the test login, bookmark, visit, search record, theme, uBlock Origin and download history were accessible. No release notes appeared after the one-time update.
- A separately keyed pair of Windows test builds used a loopback update service. Opening the browser and the Updates screen made no request. A click was required. A changed signature and a damaged object were rejected, cancelling a slow transfer removed its stage and the same build could retry. Restart was deferred when a download was active and when a private window was open.
- A successful manual update restored two ordinary tabs and showed signed notes on a new Home tab. A further start opened Home without the notes. A forced interruption of a one-time test worker after replacing only its launcher left a signed journal. Launching again completed the staged update and all 75 target hashes matched.
- In the live GitHub test an earlier Windows test build offered six changed files, transferred 17.5 MiB and reopened with all 75 target hashes correct. Two real HTTP 503 responses were recovered by retrying the affected chunk. The release check and payload download each required a separate click.

Run the [build checks](Build.md) and [feed verification](Updates.md) from a trusted checkout. For the interactive tests below, use a disposable test system. Never enable privileged remote automation in a personal profile or on an exposed host.

- `tests/memory.py mixed`, `same` and `sleep` include a loopback server and require a fresh single-tab browser per run. The auxiliary process PSS metric uses Linux /proc on Wine. Use `mixed` or `same` for an older build.
- `tests/browser_ui.py` needs `tests/fixture.py 18560`. `tests/sleep_tabs.py` uses the same fixture on port 18558. Use 100% scale with VESPER_ISOLATED_TEST=1 and TEST_PORT set to the isolated Marionette port.
- `tests/transfer_server.py` serves synthetic range-capable text downloads on 127.0.0.1:18564. Paths beginning with `/slow/` throttle the reply for pause and resume tests.

## Earlier releases

The following results refer only to the historical builds named below. Desktop acrylic, real Windows startup timing, hardware audio and driver behavior require checks on Windows hardware.


## 0.5.1 checks

| Area | Observed result |
| --- | --- |
| Tab strip | In the paired five-tab recording, a middle tab was removed in 3,017 ms on 0.5.0 and 157 ms on 0.5.1. The next tab occupied the vacated position. Other 0.5.1 runs measured 89 and 159 ms. New tabs animated. Repeated closing, 24 interrupted openings, a crowded strip and the reduced-motion path left no stranded tab or active transition counter. Timing varies by machine. |
| Tab search | No separate list button occupied the strip. All tabs opened from the main menu, showed the tab list and put the address bar in tab search mode. Ctrl+Shift+A opened search and Ctrl+Shift+F opened the extensions manager. |
| Address | The icon and host followed a redirect. Clicking or using Ctrl+L or Alt+D revealed the full path, query and fragment. The clipboard matched the URL. Checked the full address option, site controls, cached SVG and PNG icons and 100 rapid focus and typing trials. |
| Loading | On a delayed response, the line advanced inside the address field, reached its full width and faded out. The sampling check rejected any visible part outside the field. |
| Extensions | Checked the empty panel and a private window. A signed uBlock Origin installation filtered the test page and opened its own popup when pinned and unpinned. Add opened the Vesper catalog. Manage extensions opened the installed manager. After upgrading a test profile, both uBlock Origin and Dark Reader remained available. |
| Sound | The volume slider stayed visible across 25 sampled frames after the panel appeared. Rechecked media state, dynamic media, embedded frames, mute, reset, navigation and isolation from other tabs. |
| Video | A 70-second VP8 test clip ran in both a standard player and a player without browser controls. Hovering exposed the native Picture-in-Picture button only when enabled in Appearance. Disabling it restored the previous pixels. Ctrl+Shift+] still opened the player. The test network denied direct YouTube access, so these checks used local pages. |
| Scaling | The browser’s scale preference simulated seven scales from 100% through 250%. Checked all eight settings pages and the compact address, volume slider and reset, empty Extensions panel, All tabs and tab search. |
| Installation | The small ZIP installer upgraded an intact 0.5.0 installation without downloading the engine. A fresh online WebSetup install and an offline setup run produced the same 75 files. The toolkit archive contained 23 changes and the browser archive contained 114. Verified profile file hashes across installation and removal. Start menu and desktop shortcuts launched the installed browser. |
| Build | Eight Python and eleven JavaScript unit tests passed. The previous application’s archive relocation table matched a clean regeneration. Rebuilding the application from the source ZIP produced the same file manifest. |

The six-second comparison stacks two real-time Windows tab-strip recordings at 60 fps. The times measure from the browser’s TabClose event until the next animation frame that observes the tab has left the document. The longer demo uses a regular Start menu launch, the Lake Braies theme and two separately installed extensions. Both captures show the application area. Wine renders dark borders around popup shadows.

One instrumented Wine launch with the remote test driver and startup cache purge stopped responding after a same-version reinstall. Resetting the isolated Wine session allowed the same test profile and a clean profile to start. Five consecutive normal launches using Start and desktop shortcuts opened Settings, returned to Home and exited. The cause of the one stalled test launch remains undetermined.

## 0.5.0 baseline

These are earlier checks of the initial Windows release. Entries above describe the changes exercised again for 0.5.1.

| Area | Observed result |
| --- | --- |
| Release inputs | Verified the Mozilla-signed SHA512SUMS list, matching Windows media size and SHA-512, native launcher digest, engine build ID and LZMA SDK checksum. |
| Application | Verified 75 files in the staged and installed trees. Both executables and the platform DLL are x64. The modified resource archives contain 23 toolkit and 102 browser additions or changes. The upstream launcher's non-resource executable sections were unchanged. |
| Installation | Installed using the extracted web ZIP, including an online download and a separate cached-media test. The complete setup also installs offline. Start menu and optional desktop shortcuts launch Vesper. A local HTML document with spaces and non-ASCII characters, a web address and a private window opened successfully. |
| Upgrade and removal | Setup refused to replace a running browser. Damaged cached media did not replace an existing installation. Simulated interruptions at staging and both renames recovered. An unmarked existing folder was preserved. Reinstall and uninstall retained test profile files. Uninstall removed application files, shortcuts and registration. |
| Window | Verified one horizontal tab strip, normal Win32 move and resize behavior, double-click maximize, window icons and native relaunch metadata. No global opacity or window-style replacement. |
| First run | Delivered a fullscreen centered small white mark on black followed by the landscape, birds and title. Completed the theme selection and tested import, skip, replay and Escape. |
| Scaling | The theme panel fit at seven requested scales from 100% to 250% on a 1540 × 962 desktop. All eight settings pages passed the 56 width and navigation checks, with Gecko's device pixel conversion set in the test profile. |
| Startup | Tested normal relaunch and Gecko's OS restart flag. The final restart test restored four tabs, including two pinned tabs, in Continue mode. Switching to Home produced one Home tab with no previous websites loaded. This did not power-cycle a physical machine. |
| Search and privacy | Checked DuckDuckGo submissions in both browsing modes, strict tracking protection, Global Privacy Control, extension signature enforcement and disabled telemetry and remote suggestions. Zero of 80 quick typing or paste attempts after Ctrl+L and Alt+D leaked input into the page in the final test. |
| Navigation | The progress line increased in width over a delayed page load and faded to zero. Verified SVG, PNG and ICO favicon handling, plus reuse of the local icon cache. Home shortcut add, drag, edit, reload and remove worked. |
| Translation | A French page translated into English. A fresh copy translated again after the browser was put offline following the language download. |
| Media | Set 50% and checked HTML audio, video, cross-origin embedded media, dynamically created players, web components, player volume changes, native mute, reset, navigation and tab isolation. Also switched from 35% on one tab to 100% on another and back. These checks cover media state, not speaker loudness. |
| Extensions | Added signed uBlock Origin 1.78.0 through Vesper's extension catalog and native permission dialog. Its popup recognized the loopback site. The control script ran while the ad script was blocked. Disabling filtering for that site let the ad script run, and re-enabling stopped it. A signed Dark Reader install from the migrated extension list styled the same page. |
| Website sign-in | Google Accounts loaded in an ordinary isolated web tab with its own icon and account identifier field. No identifier or password was submitted during the Firefox-based sign-in checks. Authentication past that point remains unverified. |
| Import | Generated Comet profile imported three bookmarks, one shortcut, one history address, two tabs and an extension name. Source files still matched their pre-import digests. Reimport of the same Comet and earlier Vesper profiles added zero duplicates. Also exercised the previous Vesper Home database and cached favicon readers. |

## Physical Windows checks still required

Wine does not implement Windows Desktop Window Manager acrylic. It showed a four-pixel white edge on top and left of a maximized window in both the upstream Windows browser and Vesper. Native Windows glass appearance, final border rendering, taskbar grouping, Alt+Tab rendering, snap layouts, multiple display DPI transitions, actual restart and hardware audio output need a physical Windows test. The first-launch frame transition can briefly flash during a Wine window resize. Extension compatibility varies. DRM, passkeys, Windows Hello and every website have not been independently certified.

For a native check, enable Transparency effects on a supported Windows 11 desktop. Select Glass, open Home and move a window behind it. The color should follow the moving window with a soft blur, with text and loaded web pages staying opaque. Drag empty tab-strip space, resize each edge, maximize, restore, snap and inspect the app in Alt+Tab. Check with Windows contrast themes or battery saver enabled as well.

## Repeatable checks

The network-free tests run without a browser. Use Python 3.11 or newer.

```sh
python3 -m unittest discover -s tests
node --test tests/*.test.mjs
python3 tests/verify_installation.py build/application release/Application-SHA256.txt
```

The last command takes the installed application directory and the release manifest. An example in Windows PowerShell, from the extracted source tree with a trusted copy of Application-SHA256.txt, follows.

```powershell
python tests/verify_installation.py "$env:LOCALAPPDATA\Programs\Vesper Browser" .\Application-SHA256.txt
```

The integration fixtures require isolated test systems. Never enable privileged remote automation in a real profile or on an exposed host. The released shortcuts do not start remote control. `tests/fixture.py` serves only loopback pages on port 18558 by default. The integration checks use the browser's built-in Marionette protocol on a disposable Windows profile, an isolated virtual display and synthetic keyboard and pointer input. `tests/focus.py` and `tests/display.py` require VESPER_ISOLATED_TEST=1. Use TEST_PORT to match the private test runner's port. Start focus.py on the loopback /typing page and display.py on Home after onboarding has completed. `tests/audio.py` exercises the per-tab media controls. `tests/window-probe.cpp` is a read-only Win32 window probe for test machines.

The release-specific scripts use a separate loopback fixture started with `python3 tests/fixture.py 18560`. Run each script from an isolated Wine display at 100% scale with one regular tab, first run complete, a temporary profile, `VESPER_ISOLATED_TEST=1` and the matching `TEST_PORT`. They send real keyboard and mouse events on that display. The player test uses ffmpeg and ImageMagick. The extension test expects signed uBlock Origin as an unpinned extension. The other scripts require no extension.

```sh
python3 tests/tab_strip.py
python3 tests/window_controls.py
python3 tests/player_overlay.py
python3 tests/extensions_panel.py
```

For `python3 tests/controls_display.py`, use the same test display without extensions. Maximize the window, visit `http://www.vesper.localhost:18560/typing` and give the page focus. The test restores the profile’s display scale when finished.

Use the published SHA-256 files to check for transfer or packaging damage. A checksum supplied with a download cannot independently authenticate the publisher.
