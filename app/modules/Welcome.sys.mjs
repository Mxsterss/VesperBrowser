import { themes, themeName } from "resource:///modules/vesper/Themes.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";

let presenting;
export function cancelPending(win) {
  const root=win.document.documentElement;
  root.removeAttribute("vesper-opening");
  if (root.hasAttribute("vesper-fullscreen-requested")) {
    root.removeAttribute("vesper-fullscreen-requested");
    if (win.fullScreen) win.fullScreen=false;
    else if (root.getAttribute("sizemode")==="fullscreen") root.setAttribute("sizemode","normal");
  }
}
export function shouldOpen(win) {
  return !presenting && !Services.prefs.getBoolPref("vesper.welcome.complete",false)
    && !PrivateBrowsingUtils.isWindowPrivate(win) && !win.document.documentElement.hasAttribute("chromehidden");
}

function fly(target, doc) {
  target.replaceChildren();
  const ns = "http://www.w3.org/2000/svg";
  for (const [x,y,scale,period,delay] of [[0,0,1,1.56,0],[34,16,.76,1.7,-1.34],[75,-12,.93,1.44,-.52],
    [114,9,.82,1.63,-.33],[147,-9,.71,1.57,-1.18]]) {
    const svg = doc.createElementNS(ns,"svg");
    svg.setAttribute("viewBox","0 0 32 19");
    svg.style.cssText = "left:"+x+"px;top:"+y+"px;width:"+(20*scale)+"px;--period:"+period+"s;--offset:"+delay+"s;";
    for (const d of ["M15.9 11.6Q10 1.8 0 3.8Q8.9 5.2 15.9 14.3Z","M15.7 11.9Q21.7 3.5 32 5.1Q23.8 6.7 15.7 14.3Z",
      "M13.7 10.1q1.6-.6 3.4 1.2l3.1 3.5-4.1-1.1-1.4-1.8-2.2-1.2z"]) {
      const path=doc.createElementNS(ns,"path");
      path.setAttribute("d",d);
      svg.append(path);
    }
    target.append(svg);
  }
}

export function show(win,replay=false) {
  const doc = win.document, root=doc.documentElement;
  const dialog = doc.getElementById("welcome");
  const browser = win.gBrowser;
  const start = browser.currentURI?.specIgnoringRef;
  if (presenting || !replay && (!shouldOpen(win) || !["about:newtab","about:home","about:blank"].includes(start))) {
    if (!dialog.open) cancelPending(win);
    return;
  }
  presenting = win;
  const controller = new win.AbortController();
  const on = (el,type,fn,capture=false) => el.addEventListener(type,fn,{capture, signal:controller.signal});
  const $ = sel => dialog.querySelector(sel);
  const wasFull = win.fullScreen && !root.hasAttribute("vesper-fullscreen-requested");
  const focus = doc.activeElement;
  const animated = root.hasAttribute("vesper-motion");
  const sheet=$(".setup-sheet"), opening=$(".overture"), palette=$(".nt-swatches");
  let selected=themeName(), leaving=false;
  function choose(name) {
    selected = name;
    for (const item of palette.children) item.setAttribute("aria-pressed", String(item.dataset.theme === name));
  }
  function stage(choices) {
    opening.hidden = choices;
    sheet.hidden = !choices;
    dialog.className = choices ? "setting-up" : "back";
    (choices?sheet:opening).querySelector("h1").focus({preventScroll:true});
  }
  function clean() {
    controller.abort();
    presenting = null;
    root.removeAttribute("vesper-opening");
    root.removeAttribute("vesper-fullscreen-requested");
    if (dialog.open) dialog.close();
    dialog.getAnimations().forEach(a=>a.cancel());
    dialog.setAttribute("data-waiting-for-window","");
    dialog.className = "";
    if (!wasFull && win.fullScreen) win.fullScreen=false;
  }
  async function finish(action) {
    if (leaving) return;
    leaving=true;
    if (action !== "skip" && action !== "exit") Services.prefs.setStringPref("vesper.theme",selected);
    if (!replay) Services.prefs.setBoolPref("vesper.welcome.complete",true);
    if (animated && action !== "exit") {
      root.setAttribute("vesper-opening","leaving");
      const fade = dialog.animate([{opacity:1,transform:"scale(1)"},{opacity:0,transform:"scale(1.025)"}],
        {duration:300,easing:"cubic-bezier(.36,.03,.18,1)",fill:"forwards"});
      await fade.finished.catch(()=>{});
    }
    if (win.closed) return;
    clean();
    if (action==="import") {
      const empty=["about:newtab","about:home","about:preferences"].includes(browser.selectedBrowser.currentURI.specIgnoringRef);
      win.openTrustedLinkIn("about:preferences#vesper-import",empty?"current":"tab");
    } else if (replay && focus?.isConnected) focus.focus({preventScroll:true});
    else if (action!=="exit") win.gURLBar.focus();
  }
  on(win,"unload",()=>{controller.abort();presenting=null;});
  on(dialog,"cancel",e=>{e.preventDefault();finish("skip");});
  on(win,"keydown",e=>{
    if (e.isComposing || e.repeat) return;
    if (e.key==="Escape" || e.key==="F11") {
      e.preventDefault(); e.stopImmediatePropagation(); finish("skip");
    } else if (e.key==="Enter" && (e.target.localName==="h1" || e.target===dialog)) {
      e.preventDefault(); e.stopImmediatePropagation(); sheet.hidden ? stage(true) : finish("start");
    } else if (e.altKey && e.key==="ArrowLeft") {
      e.preventDefault();stage(false);
    }
  },true);
  on(browser.tabContainer,"TabSelect",()=>finish("exit"));
  on(dialog,"click",e=>{
    const button=e.target.closest("button");
    if (!e.isTrusted || !button || leaving) return;
    if (button.dataset.theme) choose(button.dataset.theme);
    else if (button.dataset.do==="choose") stage(true);
    else if (button.dataset.do==="back") stage(false);
    else finish(button.dataset.do);
  });
  try {
    $(".setup-skip").textContent = replay?"Exit setup":"Skip setup";
    palette.replaceChildren();
    for (const [name,[label,color]] of Object.entries(themes).slice(0,6)) {
      const item=doc.createElementNS("http://www.w3.org/1999/xhtml","button");
      item.dataset.theme=name;
      item.className="theme-"+name;
      item.type="button";
      item.style.setProperty("--shade",color);
      item.append(doc.createElementNS("http://www.w3.org/1999/xhtml","span"),label);
      palette.append(item);
    }
    choose(selected);
    fly($(".swifts"),doc);
    const art = $("#welcome-art");
    art.src="chrome://browser/content/vesper/welcome.jpg";
    const ready = art.decode().catch(()=>{});
    sheet.hidden=true;
    opening.hidden=false;
    dialog.className="opening";
    dialog.showModal();
    root.setAttribute("vesper-opening","active");
    win.gURLBar.view?.close();
    if (!win.fullScreen) win.fullScreen=true;
    // Do not let a delayed window, fullscreen transition or disk decoding
    // consume any of the hold on the centered 30px mark.
    const next = () => new Promise(resolve=>win.requestAnimationFrame(resolve));
    const pause = ms => new Promise(resolve=>win.setTimeout(resolve,ms));
    (async()=>{
      await Promise.race([ready,pause(2700)]);
      const until = win.performance.now()+1600;
      while (!leaving && !win.closed && !win.fullScreen && win.performance.now()<until) await next();
      let previous="", frames=0;
      while (!leaving && !win.closed && frames<4) {
        await next();
        const layout = win.innerWidth+"x"+win.innerHeight;
        frames = !doc.hidden && layout===previous ? frames+1 : 0;
        previous = layout;
      }
      if (leaving || win.closed || !dialog.open) return;
      dialog.removeAttribute("data-waiting-for-window");
      dialog.focus({preventScroll:true});
    })().catch(error=>{console.error(error);if (!win.closed)clean();});
  } catch (error) {
    console.error(error);
    clean();
  }
}
