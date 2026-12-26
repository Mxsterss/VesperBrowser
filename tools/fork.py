"""Vesper UI fork, pinned to a specific pair of Mozilla engine artifacts.

All edits of upstream files are fail-closed, with source checks in the build
and before/after hashes for each changed file. Nothing patches engine code
at run time. The same scripts build Windows and the Linux test image.
"""
import json
import re
import hashlib
from pathlib import Path
import omni
import update_metadata

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'app'
ASSET = ROOT / 'assets'
VER = (ROOT / 'VERSION').read_text().strip()
C = 'chrome/browser/content/browser/'
BR = 'chrome/browser/content/branding/'
BASE = 'moz-src/browser/components/'
NT = 'chrome/browser/builtin-addons/newtab/vesper/'
MPL = ('/* This Source Code Form is subject to the terms of the Mozilla Public\n'
       ' * License, v. 2.0. If a copy of the MPL was not distributed with this\n'
       ' * file, You can obtain one at http://mozilla.org/MPL/2.0/. */\n')


def sha(body):
    return hashlib.sha256(body).hexdigest()


def read(file):
    return (ROOT / file).read_bytes()


def text(file):
    return (ROOT / file).read_text().replace('@@VERSION@@', VER)


def edit(data, name, old, new, count=1):
    raw = data[name].decode('utf-8')
    if raw.count(old) != count:
        raise ValueError(f"{name}: expected {count} match(es) for {old[:80]!r}, found {raw.count(old)}")
    data[name] = raw.replace(old, new).encode()


def replace_section(data, name, start, end, value):
    body = data[name].decode()
    if body.count(start) != 1:
        raise ValueError(f'{name}: unexpected section start {start}')
    head, rest = body.split(start)
    _, tail = rest.split(end, 1)
    data[name] = (head + value + end + tail).encode()


def install_tree(data, folder, prefix):
    for path in sorted(folder.rglob('*')):
        if path.is_file():
            target = prefix + path.relative_to(folder).as_posix()
            if target in data:
                raise ValueError(target)
            data[target] = path.read_bytes().replace(b'@@VERSION@@', VER.encode())


def brand(data):
    data['localization/en-US/branding/brand.ftl'] = (
        '\n'.join(f'-brand-{key}-name = Vesper' for key in ('shorter','short','shortcut','full','product')) +
        '\n-vendor-short-name = Vesper\ntrademarkInfo = Vesper is an independent browser built with Gecko.\n').encode()
    data['chrome/en-US/locale/branding/brand.properties'] = (
        b'brandShorterName=Vesper\nbrandShortName=Vesper\nbrandFullName=Vesper\n')
    for key in list(data):
        if not key.startswith(BR):
            continue
        name = key[len(BR):]
        if m := re.match(r'icon(\d+)\.png$', name):
            data[key] = read(f'assets/icons/vesper{m[1]}.png')
        elif name.endswith('.png'):
            data[key] = read('assets/vesper.png')
        elif name == 'document.ico':
            data[key] = read('assets/vesper.ico')
        elif name.endswith('.svg'):
            data[key] = read('assets/wordmark.svg' if 'wordmark' in name else 'assets/vesper.svg')


def toolkit(data):
    # A player can disappear with its process before actor teardown.
    edit(data,'moz-src/toolkit/actors/PictureInPictureChild.sys.mjs',
         '      video.removeEventListener("emptied", this);\n      video.removeEventListener("loadedmetadata", this);\n      video.removeEventListener("durationchange", this);',
         '''      if (Cu.isDeadWrapper(video)) continue;
      video.removeEventListener("emptied", this);
      video.removeEventListener("loadedmetadata", this);
      video.removeEventListener("durationchange", this);''',2)
    edit(data,'chrome/toolkit/content/global/aboutSupport.js',
         'if (ChromeUtils.getWMFContentDecryptionModuleInformation !== undefined) {',
         '''if (ChromeUtils.getWMFContentDecryptionModuleInformation !== undefined &&
          (AppConstants.platform !== "win" ||
            ChromeUtils.importESModule("resource:///modules/vesper/Platform.sys.mjs").canInspectMedia())) {''')
    # Library documents keep their native controls, permissions and signing
    # indicators. Replace browser/empty-state illustrations, not third-party
    # metadata or security messages about other software.
    for key in list(data):
        if (key.startswith('chrome/toolkit/skin/classic/global/illustrations/kit-') or
                key.endswith(('/kit-addons.svg','/kit-themes.svg','/cpm-fox-illustration.svg'))):
            data[key] = read('assets/seal.svg')
    data['chrome/toolkit/content/mozapps/extensions/aboutaddons.css'] += b'\n'+read('app/pages/inside.css')
    # Names of built-in features, not names of outside products, licensing
    # records or extension signing authorities.
    path = 'localization/en-US/toolkit/branding/brandings.ftl'
    for old,new in (('Firefox Screenshots','Screenshots'),('Firefox Translations','Vesper Translate'),
                    ('Firefox Suggest','History and bookmarks'),('Firefox Home','Vesper Home'),
                    ('Firefox View','Tab overview'),('Firefox Labs','Experimental features')):
        edit(data,path,old,new)
    for name in list(data):
        if name.startswith('chrome/en-US/') and name.endswith(('netError.properties','appstrings.properties')):
            data[name] = data[name].replace(b'Firefox',b'Vesper')
    # Keep contrast steps and forced-colour rules. Replace the Nova browser
    # palette in the shared toolkit so internal dialogs match Vesper too.
    path = 'chrome/toolkit/skin/classic/global/design-system/tokens-shared.css'
    tokens = data[path].decode()
    for key, values, steps in [
        ("gray", "f7f9f8 eef1ef e1e6e3 d4dcda c3cdca b3bfbd 9fadaa 8c9c99 798a87 606f6c 4d5a58 3f4947 343c3b 2c3231 252a2a 1c2021 171b1c 121516", range(5,91,5)),
        ("violet", "e6f8f4 d0f1eb a9e8dd 89d4c7 56b6a7 267a70 1c615a 174843 133630 0c2321", range(0,91,10)),
        ("violet-desaturated", "edf5f2 dbeae6 c1d7d1 a3c1b9 819f99 617e78 475e59 334744 233331 172522", range(0,91,10)),
    ]:
        for i, value in zip(steps, values.split(), strict=True):
            name = f"--color-{key}-{i:02}" if i==5 else f"--color-{key}-{i}"
            tokens, n = re.subn(r'(?m)^      '+re.escape(name) + r': #[0-9a-f]{6};','      ' + name + ': #' + value + ';',tokens)
            if n != 1:
                raise ValueError(f'Cannot safely recolor {name} ({n})')
    data[path] = tokens.encode()
    path = 'modules/AppConstants.sys.mjs'
    for k in ('MOZ_UPDATER','MOZ_DATA_REPORTING','MOZ_OFFICIAL_BRANDING','MOZ_CRASHREPORTER'):
        edit(data, path, f'{k}: true,', f'{k}: false,')
    replace_section(data, path, '  MOZ_TELEMETRY_REPORTING:', '  MOZ_UPDATER:',
                    '  MOZ_TELEMETRY_REPORTING: false,\n\n')
    # Internal product/extension IDs remain compatible with Gecko. All UI
    # references to the static display name use the Vesper identity.
    edit(data, path, 'MOZ_APP_DISPLAYNAME_DO_NOT_USE: "Firefox"', 'MOZ_APP_DISPLAYNAME_DO_NOT_USE: "Vesper"')
    # Apply the engine's complete Strict set once, not a series of default
    # values that makes Standard and Strict indistinguishable. Respect policy
    # and later user changes, including when a user switches to Standard.
    path = BASE + 'protections/ContentBlockingPrefs.sys.mjs'
    edit(data,path,'  init() {\n    this.setPrefExpectationsAndUpdate();',
         '''  init() {
    const prefs = Services.prefs;
    if (!prefs.getBoolPref("vesper.privacy.initialized", false)) {
      const managed = Services.policies?.getActivePolicies();
      if (!prefs.prefHasUserValue(this.PREF_CB_CATEGORY) &&
          !prefs.prefIsLocked(this.PREF_CB_CATEGORY) &&
          !managed?.EnableTrackingProtection && !managed?.Cookies) {
        prefs.setStringPref(this.PREF_CB_CATEGORY, "strict");
      }
      prefs.setBoolPref("vesper.privacy.initialized", true);
    }
    this.setPrefExpectationsAndUpdate();''')
    # Native address bar, context search and private windows share this default.
    # User selection still takes precedence, including after a restart.
    path = 'moz-src/toolkit/components/search/SearchService.sys.mjs'
    # Keep upstream compatibility rules, safe endpoints and localized search
    # parameters. Vesper does not participate in upstream referral programs.
    edit(data,path,'''    return this.#engineSelector.fetchEngineConfiguration(
      searchEngineSelectorProperties
    );''','''    const selected = await this.#engineSelector.fetchEngineConfiguration(
      searchEngineSelectorProperties
    );
    const engines = selected.engines.filter(e => e.identifier !== "perplexity").map(engine => {
      const urls = { ...engine.urls };
      for (const [type, spec] of Object.entries(urls)) {
        if (!spec?.params) continue;
        const params = spec.params.filter(p => {
          if (p.value?.includes("{partnerCode}") || p.value?.startsWith("Mozilla-")) return false;
          if (engine.identifier === "google" && p.name === "channel") return false;
          if (engine.identifier === "bing" && p.name === "form" && p.value?.startsWith("MOZ")) return false;
          return true;
        });
        urls[type] = { ...spec, params };
      }
      return { ...engine, partnerCode: "", urls };
    });
    return { ...selected, engines };''')
    edit(data, path, '''    this.#searchDefault = refinedConfig.appDefaultEngineId;
    this.#searchPrivateDefault = refinedConfig.appPrivateDefaultEngineId;''',
         '''    const ddg = refinedConfig.engines.some(engine => engine.identifier == "ddg");
    this.#searchDefault = ddg ? "ddg" : refinedConfig.appDefaultEngineId;
    this.#searchPrivateDefault = ddg ? "ddg" : refinedConfig.appPrivateDefaultEngineId;''')
    # Windows can hand a second plain desktop activation to the first
    # process before its original window is even registered. Coalesce it
    # here as well as in the launcher. Never interfere with explicit URLs,
    # Ctrl+N, private launches, or startup restoration of multiple windows.
    edit(data,BASE+'BrowserContentHandler.sys.mjs',
         '  handle: function dch_handle(cmdLine) {\n    let urls = [];',
         '''  handle: function dch_handle(cmdLine) {
    let urls = [];
    if (AppConstants.platform==="win") {
      const activate=cmdLine.handleFlag("vesper-activate",false);
      const restart=cmdLine.length===1 && cmdLine.findFlag("os-restarted",false)===0;
      if (cmdLine.state!==Ci.nsICommandLine.STATE_INITIAL_LAUNCH &&
          !cmdLine.preventDefault && ((activate && !cmdLine.length) || restart)) {
        const win=lazy.BrowserWindowTracker.getTopWindow({private:false,allowFromInactiveWorkspace:true});
        if (win) {
          if (win.windowState===win.STATE_MINIMIZED) win.restore();
          win.focus();
          cmdLine.preventDefault=true;
          return;
        }
        // An empty startup window is still becoming a normal browser.
        if (Services.wm.getMostRecentWindow("navigator:blank")) {
          cmdLine.preventDefault=true;
          return;
        }
      }
    }''')
    # A user who explicitly enables start-at-login needs the same app
    # configuration as the desktop shortcut, never the raw engine defaults.
    edit(data,'modules/launchonlogin/WindowsLaunchOnLogin.sys.mjs',
         '''          this.quoteString(Services.dirsvc.get("XREExeF", Ci.nsIFile).path) +
          " -os-autostart";''',
         '''          this.quoteString(Services.dirsvc.get("XREExeF", Ci.nsIFile).path) +
          " -app " + this.quoteString(PathUtils.join(Services.dirsvc.get("GreD",Ci.nsIFile).path,"browser","application.ini")) +
          " -os-autostart";''')
    # Limit transparency to the two packaged documents. Other pages always
    # have a solid canvas, even when their own CSS background is transparent.
    path = BASE + 'tabbrowser/Tabbrowser.sys.mjs'
    edit(data, path, '''            lazy.AIWindow.isAIWindowActive(this.#documentGlobal) &&
              lazy.AIWindow.isAIWindowContentPage(aLocation)''',
        '''            aLocation?.specIgnoringRef === "about:home" ||
            aLocation?.specIgnoringRef === "about:newtab"''')
    edit(data, path, '    let uniqueId = Tabbrowser.#generateUniquePanelID();\n    let panel = this.getPanel(browser);',
         '''    // A first home tab does not always trigger a top-level change before paint.
    const vesperStart = this.documentGlobal.gBrowserInit.uriToLoadPromise;
    if (typeof vesperStart == "string" && ["about:home", "about:newtab"].includes(vesperStart)) {
      browser.setAttribute("transparent", "true");
    }
    let uniqueId = Tabbrowser.#generateUniquePanelID();
    let panel = this.getPanel(browser);''')
    # A full strip uses native smooth scrolling instead of a width change.
    # Still play the short entrance of the inner stack for user-opened tabs.
    edit(data,path,'    this.tabContainer.markTabOpening(t);',
         '''    this.tabContainer.markTabOpening(t);
    if (!animate && !skipAnimation && !pinned && this.tabContainer.overflowing &&
        !this.tabContainer.verticalMode && !this.documentGlobal.gReduceMotion) {
      this.tabContainer.vesperRevealTab(t);
    }''')
    # A rapid second mouse close can suppress the transition while the
    # neighbouring tabs have their temporary widths locked by the strip.
    edit(data, path, '      aTab.removeAttribute("fadein");\n    }\n\n    aTab.style.maxWidth',
         '      this.tabContainer.vesperResizeTab(aTab, false);\n    }\n\n    aTab.style.maxWidth')
    path = BASE + 'customizableui/CustomizableUI.sys.mjs'
    edit(data, path, '''          "tabbrowser-tabs",
          "new-tab-button",
          "spring",
          "alltabs-button",
          "smartwindow-group-tabs-button",
          "ai-window-toggle",''',
         '''          "alltabs-button",
          "tabbrowser-tabs",
          "new-tab-button",
          "spring",''')
    replace_section(data, path, '    let navbarPlacements = [', '    ].filter(name => name);',
        '''    let navbarPlacements = [
      "back-button", "forward-button", "stop-reload-button", "home-button",
      "urlbar-container", "downloads-button",
      AppConstants.MOZ_DEV_EDITION ? "developer-button" : null,
''')
    # Home-only startup must not restore pinned websites. Keep those tabs in
    # the deferred state, so explicit Restore previous session is possible.
    edit(data, BASE+'sessionstore/SessionStore.sys.mjs','        if (window.tabs[tIndex].pinned) {',
         '''        if (window.tabs[tIndex].pinned && Services.prefs.getIntPref("browser.startup.page",1) !== 1) {''')
    edit(data,BASE+'sessionstore/SessionStartup.sys.mjs','    if (this.#resumingAfterOsRestart) {',
         '''    if ((this.#resumingAfterOsRestart || Services.appinfo.restartedByOS) &&
        Services.prefs.getIntPref("browser.startup.page", 1) === 1) {
      this.#resumeSessionOnce = false;
      this.#resumingAfterOsRestart = false;
      Services.prefs.setBoolPref("browser.sessionstore.resume_session_once", false);
      Services.prefs.setBoolPref("browser.sessionstore.resuming_after_os_restart", false);
    }
    if (this.#resumingAfterOsRestart) {''')
    # ServiceRequest assumes an Array instead of the policy object in this
    # release. Retain the proxy source check for machines with real policies.
    edit(data, 'modules/ServiceRequest.sys.mjs',
         'let policies = Services.policies.getActivePolicies()?.filter(p => p.Proxy);',
         'let policies = Services.policies.getActivePolicies()?.Proxy ? [true] : [];')


def browser(data):
    brand(data)
    skin = 'chrome/browser/skin/classic/browser/'
    for name in ('window-firefox','sidebar/firefox','fxa/avatar-fox','fxa/avatar-fox-circle','preferences/mozilla-16',
                 'preferences/fox-ai','sidebar/foxy'):
        if skin+name+'.svg' in data:
            data[skin+name+'.svg'] = read('assets/seal.svg')
    for name in ('firefox','share-firefox','firefox-enterprise'):
        data[C+'logos/'+name+'.svg']=read('assets/seal.svg')
    for name in list(data):
        if name.startswith(skin+'sidebar/kit-') and name.endswith('.svg'):
            data[name]=read('assets/seal.svg')
    for name in ('pbm-logo','favicon','kit-pbw'):
        data[skin+'privatebrowsing/'+name+'.svg']=read('assets/private.svg')
    data[skin+'privatebrowsing/fox-tail.svg']=b'<svg xmlns="http://www.w3.org/2000/svg"/>'
    data[skin+'privatebrowsing/aboutPrivateBrowsing.css'] += b'\n'+read('app/pages/private.css')
    path = 'localization/en-US/browser/aboutPrivateBrowsing.ftl'
    for key,value in [
        ('header','Private browsing'),
        ('subheader2','When you close all private windows, Vesper clears their history, cookies and site data.'),
        ('body','Downloads and bookmarks stay on your device. Websites and your network can still see activity.'),
    ]:
        start='about-private-browsing-nova-info-'+key+' = '
        replace_section(data,path,start,'\n',start+value)
    path = C+'aboutlogins/aboutLogins.html'
    replace_section(data,path,'          <li data-l10n-id="login-intro-instructions-fxa2"',
                    '          <li data-l10n-id="login-intro-instructions-fxa-passwords-help">',
                    '          <li>Use the plus button to add a login, or save it when Vesper asks.</li>\n')
    # Passwords has a deliberately tighter font policy. Use native lettering
    # there, without loosening the security policy of the login manager.
    library_css=read('app/pages/inside.css')
    data[C+'firefoxview/firefoxview.css']+=b'\n'+library_css
    data[C+'aboutlogins/aboutLogins.css']+=b'\n'+library_css[library_css.index(b':root {'):].replace(b'VesperUI,',b'"Segoe UI",')
    data[C+'aboutlogins/components/login-intro.css']+=b'\n.illustration{width:72px;height:72px;margin:36px 0 16px;}\n'
    path='localization/en-US/browser/aboutLogins.ftl'
    edit(data,path,'Save your passwords to a safe spot','Your saved passwords')
    replace_section(data,path,'login-intro-description2 = ','\n',
                    'login-intro-description2 = Vesper stores passwords in this profile. Use a primary password to help protect them on this device.')
    replace_section(data,path,'about-logins-intro-import3 = ','\n',
                    'about-logins-intro-import3 = You can also <a data-l10n-name="import-file-link">import a password file</a>.')
    replace_section(data,C+'utilityOverlay.js','function openAboutDialog() {','function openReferralsPage() {',
                    '''function openAboutDialog() {
  const win = BrowserWindowTracker.getTopWindow() || window;
  win.openTrustedLinkIn("about:preferences#vesper-about","tab");
}

''')
    edit(data,C+'utilityOverlay.js','function openHelpLink(aHelpTopic) {',
         '''function openHelpLink(aHelpTopic) {
  if (aHelpTopic == "firefox-help" || aHelpTopic == "firefox-osxkey") {
    openTrustedLinkIn("about:preferences#vesper-guide", "tab");
    return;
  }''')
    for name in list(data):
        if name.startswith('chrome/en-US/') and name.endswith(('netError.properties','appstrings.properties')):
            data[name] = data[name].replace(b'Firefox',b'Vesper')
    # Route stock Settings commands to the integrated document, preserving
    # deep links to the full toolkit controls and native permission dialogs.
    path = C + 'preferences/preferences.xhtml'
    edit(data,path,'</head>', '''  <link rel="stylesheet" href="chrome://browser/content/vesper/preferences/settings.css"/>
  <script src="chrome://browser/content/vesper/preferences/settings.js"></script>
</head>''')
    edit(data,path,'</html:body>', '''  <html:main id="vesper-preferences" hidden=""></html:main>
  <html:button id="vesper-return" type="button">← Vesper settings</html:button>
</html:body>''')
    path = C + 'preferences/preferences.js'
    # Native category selection can dispatch a delayed initial change-view
    # while the Vesper pane is visible. Ignore the hidden list in that case.
    edit(data,path,'    gotoPref(event.target.view);',
         '''    if (!document.documentElement.hasAttribute("vesper-panel")) {
      gotoPref(event.target.view);
    }''')
    edit(data,path,'  const kDefaultCategoryInternalName = redesignEnabled',
         '''  if (window.VesperSettings?.route(aCategory)) return;
  const kDefaultCategoryInternalName = redesignEnabled''')
    # A fork must not fetch a stock updater, hand off to original onboarding,
    # or periodically replace our packaged first-party page with a downloaded one.
    data['defaults/preferences/firefox-branding.js'] = (MPL + '''
pref("startup.homepage_welcome_url", "");
pref("startup.homepage_welcome_url.additional", "");
pref("startup.homepage_override_url", "");
pref("app.update.url.manual", "");
pref("app.update.url.details", "");
pref("app.releaseNotesURL", "");
pref("app.releaseNotesURL.aboutDialog", "");
pref("browser.newtabpage.disableNewTabAsAddon", true);
''' + text('engine/defaults/vesper.js')).encode()
    path = 'modules/AboutNewTabRedirector.sys.mjs'
    replace_section(data, path, '  get defaultURL() {', '  newChannel() {',
                    '''  get defaultURL() {
    return "resource://newtab/vesper/home.html";
  }

''')
    replace_section(data,path,'    ChromeUtils.registerWindowActor("AboutNewTab", {',
                    '    this.wrappedJSObject = this;',
                    '''    ChromeUtils.registerWindowActor("VesperHome", {
      parent: { esModuleURI: "resource:///modules/vesper/VesperHomeParent.sys.mjs" },
      child: {
        esModuleURI: "resource:///modules/vesper/VesperHomeChild.sys.mjs",
        events: { DOMContentLoaded: { capture: true }, pageshow: {}, pagehide: {} },
      },
      matches: ["about:home", "about:newtab", "about:home#*", "about:newtab#*"],
      remoteTypes: ["privilegedabout"],
    });
''')
    # Do not initialize the sponsored feed, recommendation engine or ads.
    path = 'modules/AboutNewTab.sys.mjs'
    edit(data, path, '    if (this.activityStream && this.activityStream.initialized) {',
         '''    // Vesper Home runs in a dedicated about-page actor.
    if (Services.prefs.getBoolPref("vesper.home.enabled", true)) {
      this._activityStreamResolver?.();
      return;
    }
    if (this.activityStream && this.activityStream.initialized) {''')
    edit(data, C+'browser.js', '      : gReduceMotionManager.setting;',
         '''      : gReduceMotionManager.setting ||
        Services.prefs.getBoolPref("vesper.reduceMotion", false);''')
    # Keep the strip's own sizing and completion events. If no transition
    # was created, finalize after the style flush just like animateTabHeight.
    edit(data, C+'tabbrowser/tabs.mjs', '''      tab.toggleAttribute("height-animating", false);
      tab.setAttribute("fadein", "true");
    }
  }''', '''      this.vesperResizeTab(tab, true);
    }
  }

  vesperRevealTab(tab) {
    tab.querySelector(".tab-stack")?.animate([
      {opacity: .14, transform: "translateY(4px) scale(.972)"},
      {opacity: 1, transform: "none"}
    ], {duration: 210, easing: "cubic-bezier(.2,.82,.22,1)"});
  }

  vesperResizeTab(tab, opening) {
    if (!tab.isConnected || (opening && tab.closing)) return;
    tab.toggleAttribute("height-animating", false);
    if (opening) {
      tab.setAttribute("fadein", "true");
      if (!window.gReduceMotion) this.vesperRevealTab(tab);
    } else {
      tab.removeAttribute("fadein");
    }
    window.promiseDocumentFlushed(() =>
      this.#hasPendingTransition(tab, "max-width")
    ).then(pending => {
      if (pending || !tab.isConnected || tab.container !== this ||
          tab.hasAttribute("fadein") !== opening ||
          (opening ? this.openAnimationFinished(tab) : !tab.closing)) return;
      this.#finishTabAnimation(tab);
    });
  }''')
    # Keep the native extension widgets and permissions system. A pinned
    # extension also has a shortcut in this view, so it is never skipped.
    path = C + 'browser-addons.js'
    replace_section(data,path,'        // The button should directly open `about:addons`',
                    '      }\n\n      this.blocklistAttentionInfo =','')
    edit(data,path,'    if (this.hasExtensionsInPanel(policies)) {',
         '''    const pinned = VesperExtensions.show(panelview, policies, this);
    if (pinned || this.hasExtensionsInPanel(policies)) {''')
    edit(data, path, '  onPanelViewHiding(panelview) {\n    ++this._panelShownCount;',
         '''  onPanelViewHiding(panelview) {
    ++this._panelShownCount;
    VesperExtensions.hide(panelview);''')
    replace_section(data,path,'          // Without the discovery pane there is nowhere to send the user',
                    '        }\n      });\n    }', '')
    replace_section(data,path,'      document.l10n.setAttributes(\n        emptyStateBox.querySelector("h2"),',
                    '    }\n\n    emptyStateBox.hidden =',
                    '      VesperExtensions.empty(emptyStateBox, headingL10nId, descriptionL10nId);\n')
    path = C + 'browser.xhtml'
    panel_start = '      <panelview id="unified-extensions-view"'
    panel_head = panel_start + '\n                 class="cui-widget-panelview"\n                 mainview-with-header="true">\n'
    replace_section(data, path, panel_head, '      </panelview>',
                    panel_head + text('app/shell/extensions.xhtml'))
    # Keep local search scopes available on an empty address bar. All rows,
    # keyboard selection, URL handling and security indicators stay native.
    edit(data,C+'urlbar/UrlbarView.mjs',"    // If search mode isn't active, close the view.",
         '''    if (this.input.id === "urlbar" && this.input.focused &&
        this.panel.querySelector(".vesper-scopes")) {
      // The zero-result path skips onQueryResults. Suppress the stale
      // search-engine footer just as an ordinary empty query would.
      this.oneOffSearchButtons?.enable(false);
      this.#openPanel();
      return;
    }

    // If search mode isn't active, close the view.''')
    for modifier in ('accel','alt'):
        trigger = f'command="Browser:OpenLocation"\n         modifiers="{modifier}"'
        edit(data,path,trigger,trigger+' reserved="true"')
    edit(data, path, '</head>', '''  <link rel="stylesheet" href="chrome://browser/content/vesper/shell/browser.css"/>
  <link rel="stylesheet" href="chrome://browser/content/vesper/welcome/welcome.css"/>
</head>''')
    edit(data,path,'</html:body>', text('app/welcome/dialog.xhtml') + '\n</html:body>')
    edit(data, path, '  <script src="chrome://browser/content/browser-main.js"></script>',
         '''  <script src="chrome://browser/content/browser-main.js"></script>
  <script src="chrome://browser/content/vesper/shell/window.js"></script>
  <script src="chrome://browser/content/vesper/shell/extensions.js"></script>
  <script src="chrome://browser/content/vesper/shell/volume.js"></script>''')
    edit(data,path,'<popupset id="mainPopupSet">',
         '<popupset id="mainPopupSet">\n'+text('app/shell/volume.xhtml'))
    edit(data,path,'    <toolbaritem id="PanelUI-button"',
         '''    <toolbarbutton id="vesper-volume" class="toolbarbutton-1" tooltiptext="Tab volume" label="Tab volume" aria-haspopup="dialog" aria-controls="vesper-sound-panel" aria-expanded="false"/>
    <toolbaritem id="PanelUI-button"''')
    edit(data, path,'      <toolbarbutton id="appMenu-history-button"',
         '''      <toolbarbutton id="vesper-all-tabs" class="subviewbutton subviewbutton-nav"
                     label="All tabs" closemenu="none"/>
      <toolbarbutton id="appMenu-history-button"''')
    edit(data, C+'customizableui/panelUI.js','      case "appMenu-history-button":',
         '''      case "vesper-all-tabs":
        gTabsPanel.init();
        this.showSubView("allTabsMenu-allTabsView", target);
        break;
      case "appMenu-history-button":''')
    # Keep keyboard/hidden-tab entry points anchored to a visible button.
    edit(data, C+'tabbrowser/browser-allTabsMenu.js',
         '    allTabsButton: "alltabs-button",','    allTabsButton: "PanelUI-menu-button",')
    # On a compact secure address the site controls are near the right
    # edge. Open the panel inward. Do not alter the warning/ETP decisions.
    edit(data,C+'browser-trustPanel.js',
         '''    PanelMultiView.openPopup(this.#popup, anchor, {
      position: "bottomleft topleft",''',
         '''    const atRight = anchor && anchor.getBoundingClientRect().x > window.innerWidth / 2;
    PanelMultiView.openPopup(this.#popup, anchor, {
      position: atRight ? "bottomright topright" : "bottomleft topleft",''')
    # All entry points use the same per-window manager. Keep the Library's
    # separate embedded Places view intact, including its stock controllers.
    edit(data,C+'browser-commands.js','''    if (PrivateBrowsingUtils.isWindowPrivate(window)) {
      openTrustedLinkIn("about:downloads", "tab");
    } else {
      PlacesCommandHook.showPlacesOrganizer("Downloads");
    }''','''    const existing=Array.from(gBrowser.tabs).find(tab=>!tab.closing &&
      tab.linkedBrowser.currentURI?.spec==="about:downloads");
    if (existing) {
      gBrowser.selectedTab=existing;
      existing.linkedBrowser.focus();
    } else {
      openTrustedLinkIn("about:downloads", "tab");
    }''')
    page=C+'downloads/contentAreaDownloadsView.xhtml'
    edit(data,C+'downloads/allDownloadsView.js',
         '    let newState = DownloadsCommon.stateOfDownload(this.download);',
         '''    if (document.documentURI==="about:downloads") {
      // A server can advertise resume support after the row first appears.
      this.element.toggleAttribute("vs-resumable",!!this.download.hasPartialData);
    }
    let newState = DownloadsCommon.stateOfDownload(this.download);''')
    edit(data,page,'  </linkset>', '''    <html:link rel="stylesheet" href="chrome://browser/content/vesper/downloads/manager.css"/>
  </linkset>
  <script src="chrome://browser/content/vesper/downloads/manager.js"/>''')
    edit(data,page,'  <richlistbox flex="1"',text('app/downloads/manager.xhtml')+'\n  <richlistbox flex="1"')
    edit(data,C+'browser.xhtml','    <panelview id="downloadsPanel-mainView">','''    <panelview id="downloadsPanel-mainView">
      <hbox class="vs-downloads-heading" align="center">
        <label value="Downloads" flex="1"/>
        <image class="vs-downloads-tray" />
      </hbox>''')
    edit(data,'localization/en-US/browser/downloads.ftl',
         '    .label = Show all downloads\n    .accesskey = S',
         '    .label = All downloads\n    .accesskey = A')
    edit(data,'localization/en-US/browser/downloads.ftl',
         '    .value = No downloads for this session.',
         '    .value = No recent downloads')
    for folder in ('shell','welcome','preferences','platform','downloads'):
        install_tree(data, APP / folder, C + f'vesper/{folder}/')
    install_tree(data, APP / 'modules', 'modules/vesper/')
    data['modules/vesper/UpdateKey.sys.mjs']=update_metadata.script().encode()
    install_tree(data, APP / 'home', NT)
    for path in (C+'vesper/shell/browser.css', NT+'home.css'):
        data[path]+=b'\n'+read('app/pages/scopes.css')
    for name in ('vesper.svg','vesper.png','inter.woff2','manrope.woff2','newsreader.woff2',
                 'newsreader-italic.woff2','lake.jpg','welcome.jpg'):
        data[C + 'vesper/' + name] = read('assets/' + name)
    for name in ('vesper.svg', 'inter.woff2','manrope.woff2','newsreader.woff2','lake.jpg'):
        data[NT + name] = read('assets/' + name)
    for icon in sorted((ASSET / 'icons').glob('*.svg')):
        data[NT + 'icons/' + icon.name] = icon.read_bytes()


def patch(src, out, which):
    data, preload = omni.read(src)
    before = data.copy()
    which(data)
    changes = {key: {'before':sha(before[key]) if key in before else None,'after':sha(blob)}
               for key, blob in data.items() if before.get(key) != blob}
    if set(before).difference(data):
        raise ValueError('Unexpected deleted resources')
    omni.write(out, data, preload)
    print(f'{out}: {len(changes)} updated files')
    return changes
