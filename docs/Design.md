# How Vesper works

## Browser and native window

Vesper changes the Firefox browser UI and toolkit at build time. The Windows application uses the upstream tab browser, multiprocess navigation, site identity, certificate handling, content sandbox, Places database, extension runtime, PDF viewer, media stack and translation engine. Vesper's browser scripts are loaded by its own patched browser documents. The interface does not depend on a profile customization or an injected extension.

- `tools/fork.py` applies source edits at checked locations. `tools/omni.py` preserves startup ordering in the two resource archives. The build records changed files and hashes in Licenses/Modified-Source.zip.
- `windows/start.cpp` chooses the Vesper application definition and handles local shortcuts, the private window switch and Windows URL or document launches. An external link still goes through Gecko's OS integration checks.
- `tools/shell-resources.mjs` changes the Windows executable's product metadata, manifest name and icon groups. It checks every executable section outside the resources against the upstream binary. The modified executable is unsigned. Runtime DLLs retain their original code.
- `windows/platform.cpp` verifies that the window belongs to the current process. It sets large and small Vesper icons, taskbar grouping and relaunch metadata and requests a Windows backdrop. Gecko owns the main window, resize borders, dragging, snap and maximize behavior. There is one top tab strip. No second desktop window is placed behind it.
- `app/welcome` and `Welcome.sys.mjs` run the fullscreen introduction. The mark waits for a visible, stable window, then the landscape opens. The setup overlay keeps its keyboard focus until the user finishes, skips or presses Escape.

## Glass

On Windows 11 22H2 and later the preferred material is desktop acrylic. Gecko's `widget.windows.mica.toplevel-backdrop` value 2 maps to the native `DWMSBT_TRANSIENTWINDOW` value 3. The application uses the Windows system backdrop, plus a tint that can be adjusted in Appearance. Only the frame and the two built-in Home documents expose the backdrop. Normal websites keep their own opaque canvas.

The browser does not capture the desktop, copy the wallpaper or change the opacity of the application window. The separate landscape themes use a fixed local image by design. A legacy blur request is available on some older Windows systems. Its appearance varies. Contrast settings, power saver, a remote desktop or unavailable composition can cause Windows to use a flat color. Wine has no Windows DWM implementation suitable for verifying the effect. The preview intentionally selects a solid fallback there.

## New tabs and navigation

Home runs as a packaged privileged-about document. Window actors pass a small set of messages to the browser. Shortcut URLs must be HTTP or HTTPS and cannot include embedded credentials. Built-in shortcuts have local icons. For other shortcuts the browser tries its own favicon cache and then a letter. Home makes no calls to external icon services. Visiting a site populates the native icon cache when it provides a usable icon.

The toolbar retains the native address editor and security controls. For a loaded web page, the compact label displays the host, nonstandard port and the selected tab’s cached icon. It omits a leading www only when the rest is the registrable domain. Other subdomains, IPv6 brackets and Gecko’s international domain safety rules remain in effect. The compact label never replaces the underlying URL. Clicking the field or using Ctrl+L or Alt+D exposes the full value for copying and editing. An invalid address, an authentication prompt or an origin mismatch keeps the normal editor visible.

Both address fields can expand into search, open tabs, bookmarks and history. The progress line follows the inside bottom edge of the toolbar field. It uses the active browser’s navigation events and eases between progress notifications. Its position gives a sense of activity. The transfer percentage can vary independently. Tab search reads title, group, display host and state from eligible open tabs of the same privacy type. It only uses cached icons, clears the query and releases listeners on dismissal. The horizontal strip uses Gecko’s own tab sizing and completion events. A pointer close keeps the next close target stationary while the label and icon settle. Both Windows reduced motion and Vesper’s Appearance setting can suppress tab animation.

## Privacy and extensions

The initial configuration selects strict tracking protection, Global Privacy Control and HTTPS-first navigation. Browser usage reporting, studies, sponsored suggestions, speculative URL connections and remote search suggestions are off. These settings do not make a user anonymous. Sites see requests and normal browser signals. User searches go to the selected provider. Site protection, certificates, extension updates, platform configuration and requested language downloads still use the network. The browser does not include an account sync service.

The extension catalog uses the public Mozilla Add-ons API on an explicit search. The catalog checks publication status, extension ID, download origin, path, compatibility and file digest format. The native add-on manager verifies downloaded packages and handles permission prompts. Read publisher names and requested permissions carefully. Vesper does not bundle uBlock Origin or automatically install extensions from a migrated profile. Third-party sites, signed extensions, compatibility strings, technical identifiers and legal notices retain their own names.

The Extensions panel uses the native extension runtime for permissions, warnings, private-window filtering and unpinned actions. A pinned extension has a shortcut to its existing action. No content script runs to produce the menu. Add opens the Vesper catalog and Manage extensions opens the installed add-on manager.

The translator gets language packs when needed. It translates supported page content on the device. Manage downloaded packs under General. Google and other website sign-ins use normal tabs, cookies and site controls. Individual providers can challenge or reject sign-ins.

## Import and sessions

The Windows profile catalog checks documented or commonly used local installation directories, including earlier Vesper, Comet, Chrome, Edge, Brave and Vivaldi. A file picker covers other Chromium profiles. Import uses a read-only source and native destination APIs. Close the other browser first so its files are consistent. A missing, locked or unfamiliar store may make an individual category unavailable.

- The bookmark reader keeps folder paths. HTML bookmark import is also available.
- Home accepts up to 18 unique shortcuts. Additional imported shortcuts can be saved as bookmarks. The Vesper 0.4 reader handles its known Home keys in a bounded LevelDB snapshot. It validates records and respects deletions.
- History imports the latest eligible visit per address, up to 100,000 addresses. Existing newer visits take precedence.
- The session reader accepts supported Chromium SNSS v1 and v3 records. It restores up to 500 selected web addresses with titles and pinned status. It does not import navigation stacks, form data, authentication state or closed tabs.
- Extension names are a local review list. Passwords, session cookies, payment data and extension code stay in the original browser. Password file import is a separate, user-initiated operation.

Startup uses Gecko session storage. The fresh Home mode avoids automatically opening pinned sites, including after an OS restart. It is not a history-erasure setting. The restore mode reopens eligible tabs on the next launch. Before Gecko creates additional ordinary windows, Vesper combines the stored tabs into one window by default. It keeps pinned tabs first, preserves tab histories and groups and selects the last active tab. It drops a single redundant Home window only when it has no meaningful tab state. The option to keep separate windows skips this step. This applies to automatic restoration, leaving interactive Ctrl+N and manual recovery under user control. RegisterApplicationRestart preserves the app selection for an OS-requested relaunch. Vesper creates no startup task. A clean restart and a crash can have different recovery behavior.

## Sound

The toolbar speaker scales audio and video elements in the selected tab, including nested frames, media inserted later and players in web components. The original level is tracked per element. A setting of 50% applied to a player at 80% yields 40%. Reset restores the player's own level, and zero uses native tab mute. This is a per-tab adjustment for the current browser session. Standalone Web Audio graphs, detached audio sources and sites that continually override volume can behave differently.

## Memory and tabs

A clean launch skips spare content processes. The isolated content process pool uses a limit of two processes per site. Gecko still keeps separate sites isolated. Session restore loads background tabs on demand. Timed sleep defaults to 45 minutes and can be disabled. Gecko's system memory-pressure handling remains independent.

Each normal window schedules an idle pass once per minute with a limit of 16 discards. The pass rechecks eligibility after flushing tab state. It excludes selected, pinned, busy and protected tabs, private windows, active media and sharing, and documents that report trusted edits, including edits in subframes. The edit signal contains no field values. Gecko can veto a discard. Sleeping tabs keep their places and reload on selection. Sites can have transient application state outside browser-managed forms. Save important work before leaving a custom editor.

## Downloads

The panel, Ctrl+J and menu route to an existing Downloads tab in the same window or open one. The manager uses Gecko’s download lists, Places history, file handling and download warnings. Private windows use the private list. Clear history requires confirmation and leaves downloaded files intact.

## Updates

Vesper reads the latest main commit on GitHub only after a click in Settings → Updates. It pins the signed file list and compressed objects to that commit. The request omits cookies and referrers. GitHub can see ordinary network metadata such as the IP address. No profile, local file inventory or installed version is submitted. The separate download and restart steps also require a click. [Update design and publishing](Updates.md) explains trust, recovery and supported layouts. Add-ons, language packs and security services have independent update policies.
