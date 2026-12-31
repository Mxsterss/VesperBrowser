# Vesper for iPhone and iPad

Vesper is a native SwiftUI and WebKit browser for iOS and iPadOS 17 and later. This branch is separate from the Windows update channel. The projects share Vesper’s artwork and interaction patterns.

## Browsing

- Tap the search field to type an address or search DuckDuckGo. Suggestions stay on your device. A page shows its domain until you tap the address field. Tap its lock or warning symbol to inspect the full address.
- Tap the tab count for an overview. Search larger collections, pin a tab from its menu, or swipe the address field to move between tabs. iPad also shows a horizontal tab strip when space allows.
- Choose Private in the tab overview to use a separate temporary WebKit store. Close all private tabs to discard that store. Private visits stay out of history and session restore. Items you deliberately save, such as downloads and bookmarks, remain available.
- Press and hold a shortcut to edit it or change its order. Customize Home in Settings. You can turn on a clock, change the artwork or select a solid color, and adjust motion and shading.
- Use the page menu to bookmark the current page, search its contents, request a desktop layout, share it, or open Downloads. Files that you approve are saved in Files → On My iPhone or iPad → Vesper → Downloads.

## Platform details

This app uses the WebKit supplied by the device. It does not import a Windows profile or include a Windows extension runtime. Some sign-in providers restrict embedded web views. WebKit and the provider handle those flows. The browser does not imitate another user agent, intercept passwords or bypass certificate checks.

Regular tabs are restored on demand. Turn off **Reopen tabs at launch** in Settings for a fresh Home tab instead. The local library is stored in protected Application Support, separately from the folders visible in Files. Clearing browsing data signs you out of sites and closes tabs. Downloads and bookmarks are kept until you remove them.

## Local diagnostics

Vesper records a bounded timeline of app events and error codes in the Crash Atlas schema 1 format. This project contains its own implementation and checks. No report is sent to a service. Reports exclude page addresses, search terms, typed text, credentials, request and response contents, and private navigation. The folder retains five sessions, each with up to three 4 MiB segments. The recorder excludes this folder from iCloud backup.

After a problem, open **Files → Browse → On My iPhone or iPad → Vesper → CrashAtlas**. Choose the most recent session from the time of the issue. Review the JSONL files before sharing them. This is an event trail, so an Apple crash report may also be useful for the native stack.

## Building and signing

Open **ios/Vesper.xcodeproj** in Xcode 26.6. Choose the Vesper scheme. No dependency manager or service key is required. Set your own development team and an available bundle identifier to run a signed build on your device. Keep the same signing identity and bundle identifier across updates to keep the same app container.

The device package is an unsigned arm64 build. It requires compatible signing and provisioning before a normal iPhone or iPad can install it. There are no embedded certificates or provisioning profiles. Being able to compile and run in the simulator does not establish a physical-device test.

### Verification

Run the pure Swift checks with **bash ios/Scripts/check.sh**. They exercise address parsing, query escaping, private navigation, session and history storage, filename handling, recorder rotation and redaction. Tests use disposable directories.

The isolated GitHub workflow runs only on a push affecting this project or its workflow on **ios/vesper** with an explicit **[build ipa]** in the commit message. It uses a read-only token. It checks the device archive and matching dSYM, runs a local website and download fixture on an iPhone simulator, checks tablet layout, and exports verification logs and test screenshots separately from the IPA. Tests sample the actual welcome and Home backdrops, measure control spacing and keyboard clearance, and restart the app with both tab restoration settings. The workflow does not publish an App Store build or check for desktop updates.

Original Vesper code is MIT-licensed. Lake Braies is by Luca Bravo, distributed under the Unsplash License. *The Rocky Mountains, Lander’s Peak* by Albert Bierstadt is public domain, The Metropolitan Museum of Art, New York. Shortcut marks belong to their owners.
