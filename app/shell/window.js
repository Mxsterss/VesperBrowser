/* This file is loaded by the Vesper browser document in the parent process. */
(() => {
  "use strict";
  const root = document.documentElement;
  const pref = Services.prefs;
  const memory = ChromeUtils.importESModule("resource:///modules/vesper/Memory.sys.mjs");
  const byId = id => document.getElementById(id);
  const win = AppConstants.platform === "win";
  const platform = win ? ChromeUtils.importESModule("resource:///modules/vesper/Platform.sys.mjs") : null;
  let attached = false;
  const acrylic = window.matchMedia("(-moz-windows-mica)");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const contrast = window.matchMedia("(forced-colors: active)");
  const welcome = ChromeUtils.importESModule("resource:///modules/vesper/Welcome.sys.mjs");
  function skipPending(event) {
    if (root.getAttribute("vesper-opening")!=="pending" || event.isComposing ||
        !event.isTrusted || !["Escape","F11"].includes(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pref.setBoolPref("vesper.welcome.complete",true);
    welcome.cancelPending(window);
    window.removeEventListener("keydown",skipPending,true);
  }
  if (welcome.shouldOpen(window)) {
    root.setAttribute("vesper-opening","pending");
    // Let Gecko size the very first client area before exposing it. Keep
    // the normal size it calculated for the eventual restore.
    window.addEventListener("MozBeforeInitialXULLayout", () => {
      if (root.hasAttribute("vesper-opening") && window.toolbar.visible &&
          root.getAttribute("sizemode") !== "fullscreen" && !window.fullScreen) {
        root.setAttribute("vesper-fullscreen-requested","");
        root.setAttribute("sizemode","fullscreen");
      }
    }, {once:true});
    // Slow first-run profile creation must not consume the introduction.
    // Keep an escape hatch even before the dialog has been constructed.
    window.addEventListener("keydown",skipPending,true);
  }
  const localHome = uri => uri === "about:home" || uri === "about:newtab";
  let address=null, beam=null;

  function theme() {
    const name = pref.getStringPref("vesper.theme", "glass");
    const tint = Math.min(85, Math.max(5, pref.getIntPref("vesper.tint", 42)));
    root.setAttribute("vesper", name);
    root.setAttribute("vesper-os", AppConstants.platform);
    root.style.setProperty("--vesper-tint", String(tint / 100));
    const glass = name === "glass" && !contrast.matches;
    const material = attached && win ? platform.backdrop(window,glass,acrylic.matches,name !== "paper")
        : glass && acrylic.matches ? 1
        : glass && AppConstants.platform === "linux" && pref.getBoolPref("vesper.gtk.composited",false) ? 3 : 0;
    root.toggleAttribute("vesper-live", !!material);
    const surface=["solid","acrylic","blur","compositor"][material] || "solid";
    if (surface!==root.getAttribute("vesper-material")) root.setAttribute("vesper-material",surface);
    root.toggleAttribute("vesper-motion", !(motion.matches || pref.getBoolPref("vesper.reduceMotion", false)));
    beam?.updateMotion();
    root.toggleAttribute("vesper-frame", pref.getBoolPref("vesper.frame", true));
    root.toggleAttribute("vesper-bookmark-icons",pref.getBoolPref("vesper.bookmarkIcons",true));
  }
  theme();
  acrylic.addEventListener("change", theme);
  motion.addEventListener("change", theme);
  contrast.addEventListener("change", theme);
  // Re-evaluate the OS state after returning from Windows Personalization,
  // waking from sleep or leaving battery saver, without a timer or hook.
  if (win) window.addEventListener("activate",theme);
  // Changing a shortcut, a session option or update progress should not
  // reset the native window material or restyle every open window.
  const appearancePrefs = ["vesper.theme","vesper.tint","vesper.frame",
    "vesper.reduceMotion","vesper.bookmarkIcons","vesper.gtk.composited"];
  for (const key of appearancePrefs) pref.addObserver(key,theme);
  window.addEventListener("unload", () => {
    for (const key of appearancePrefs) pref.removeObserver(key,theme);
    acrylic.removeEventListener("change", theme);
    motion.removeEventListener("change", theme);
    contrast.removeEventListener("change", theme);
    if (win) window.removeEventListener("activate",theme);
  }, {once: true});

  // Paint changes use the displayed tab's native progress notifications only.
  // A background navigation cannot restart or finish this tab's animation.
  const loading = {
    onStateChange(progress, request, flags) {
      const wpl = Ci.nsIWebProgressListener;
      if (!(flags & wpl.STATE_IS_NETWORK) || !progress?.isTopLevel) return;
      if (flags & wpl.STATE_START) {
        // A remote nsIRequest can throw NS_ERROR_NOT_IMPLEMENTED on .name.
        // Details arrive through onLocationChange, which has a real URI.
        beam.show();
      } else if (flags & wpl.STATE_STOP) {
        beam.finish();
        address?.update();
      }
    },
    onProgressChange(webProgress, request, current, max, total, totalMax) {
      // The selected browser's filtered byte callbacks can omit webProgress.
      if (webProgress?.isTopLevel !== false) beam.bytes(total,totalMax);
    },
    onLocationChange(progress, request, uri) {
      if (progress?.isTopLevel === false) return;
      page(uri);
      if (uri?.schemeIs("about")) beam.finish(true);
    },
  };
  let bookmarkFrame=0, bookmarkObserver;
  function updateBookmarks() {
    if (bookmarkFrame || !bookmarkObserver || !byId("PlacesToolbarItems")?.firstElementChild) return;
    bookmarkFrame=window.requestAnimationFrame(()=>{
      bookmarkFrame=0;
      const current=gBrowser.currentURI?.specIgnoringRef;
      const items=byId("PlacesToolbarItems");
      if (!items || !current) return;
      // Use only the native Places nodes currently rendered in the strip.
      // Leave the actual labels in place for accessibility, drag and menus.
      for (const item of items.children) {
        if (!item.hasAttribute("scheme")) continue;
        const url=item._placesNode?.uri;
        item.toggleAttribute("vesper-current",!!url && url.split("#",1)[0]===current);
        if (!item.hasAttribute("image") && url) {
          try {
            const host=Services.io.newURI(url).displayHost.replace(/^www\./i,"");
            const letter=(host || item.label || "").trim().at(0);
            if (letter && /^[\p{L}\d]$/u.test(letter)) item.setAttribute("vesper-letter",letter.toUpperCase().slice(0,1));
            else item.removeAttribute("vesper-letter");
          } catch { item.removeAttribute("vesper-letter"); }
        } else item.removeAttribute("vesper-letter");
      }
    });
  }
  function page(uri) {
    const here = uri?.specIgnoringRef;
    const home = localHome(here);
    root.toggleAttribute("vesper-home", home);
    if (home) {
      gBrowser.selectedBrowser.setAttribute("transparent", "true");
      gBrowser.selectedTab.setAttribute("vesper-home", "true");
    } else {
      gBrowser.selectedTab.removeAttribute("vesper-home");
    }
    address?.update();
    updateBookmarks();
  }

  function setup() {
    if (!window.gBrowser?.selectedBrowser) return;
    attached = true;
    memory.watch(window);
    const items=byId("PlacesToolbarItems");
    if (items) {
      bookmarkObserver=new MutationObserver(updateBookmarks);
      bookmarkObserver.observe(items,{childList:true,subtree:true,attributes:true,attributeFilter:["label","image","scheme"]});
    }
    if (win) {
      root.setAttribute("vesper-identity", platform.identify(window));
      theme();
    }
    address=ChromeUtils.importESModule("resource:///modules/vesper/Address.sys.mjs").attachAddress(window);
    beam=ChromeUtils.importESModule("resource:///modules/vesper/Progress.sys.mjs")
      .attachProgress(window,byId("vesper-progress"));
    page(gBrowser.currentURI);
    gBrowser.addProgressListener(loading);
    if (root.hasAttribute("vesper-opening")) welcome.show(window);
    else if (win) {
      ChromeUtils.importESModule("resource:///modules/vesper/Maintenance.sys.mjs").showReceipt(window);
    }
    ChromeUtils.importESModule("resource:///modules/vesper/Scopes.sys.mjs").attachUrlbar(window);
    let active=gBrowser.selectedTab, selection;
    gBrowser.tabContainer.addEventListener("TabSelect", () => {
      const tab=gBrowser.selectedTab;
      selection?.cancel();
      // Move only the highlight. Leave the text, icons, close button and
      // hit targets stationary, including when a page is still loading.
      if (root.hasAttribute("vesper-motion") && active?.isConnected && !active.closing &&
          !tab.pinned && !tab.hasAttribute("pending") && tab.hasAttribute("fadein") &&
          !gBrowser.tabContainer.hasAttribute("movingtab")) {
        const x=tab.elementIndex<active.elementIndex ? 11 : -11;
        selection=tab.querySelector(".tab-background")?.animate([
          {transform:"translateX("+x+"px) scaleX(.95)",opacity:.4},
          {transform:"none",opacity:1}
        ],{duration:225,easing:"cubic-bezier(.18,.83,.21,1)"});
      }
      active=tab;
      page(gBrowser.currentURI);
      if (gBrowser.selectedTab.hasAttribute("busy") && !localHome(gBrowser.currentURI.specIgnoringRef)) beam.show(true);
      else beam.finish(true);
    });
    window.addEventListener("unload", () => {
      beam.destroy();
      bookmarkObserver?.disconnect();
      if (bookmarkFrame) window.cancelAnimationFrame(bookmarkFrame);
      address?.destroy();
      gBrowser.removeProgressListener(loading);
    }, {once: true});
  }
  function delayed(subject) {
    if (subject !== window) return;
    Services.obs.removeObserver(delayed, "browser-delayed-startup-finished");
    window.removeEventListener("keydown",skipPending,true);
    try {
      setup();
    } finally {
      // Do not strand users in fullscreen if a required component failed
      // before Welcome could show its dialog or decline an external URL.
      if (root.getAttribute("vesper-opening")==="pending") welcome.cancelPending(window);
    }
  }
  Services.obs.addObserver(delayed, "browser-delayed-startup-finished");
  window.addEventListener("unload", () => {
    try { Services.obs.removeObserver(delayed, "browser-delayed-startup-finished"); } catch {}
  }, {once: true});
})();
