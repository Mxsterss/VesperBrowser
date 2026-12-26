/* A passive label over the resting address field. The editor, accessible
 * value, clipboard, history and destination remain Gecko's own URL. */
const pref = "vesper.compactAddress";

export function displayDomain(uri, domains=Services.eTLD) {
  if (!uri || (!uri.schemeIs("https") && !uri.schemeIs("http")) ||
      uri.userPass || !uri.host) return "";
  // displayHostPort uses Gecko's IDN safety checks and brackets IPv6. Only
  // elide www if it is exactly one label above the registrable domain.
  // Never shorten e.g. www.co.uk, www.github.io or accounts.example.com.
  let label = uri.displayHostPort;
  if (uri.host.startsWith("www.")) {
    try {
      if (domains.getBaseDomain(uri) === uri.host.slice(4)) {
        label = label.replace(/^www\./, "");
      }
    } catch { /* Single labels and IP literals have no base domain. */ }
  }
  return label;
}

export function attachAddress(win) {
  const {document:doc,gURLBar:bar,gBrowser:tabs} = win;
  const html = (tag,id) => {
    const node=doc.createElementNS("http://www.w3.org/1999/xhtml",tag);
    node.id=id;
    return node;
  };
  const track=html("div","vesper-progress-track");
  track.setAttribute("aria-hidden","true");
  track.append(html("div","vesper-progress"));
  bar.querySelector(".urlbar-background").append(track);

  const label=html("div","vesper-domain");
  const frame=html("span","vesper-domain-icon");
  const image=doc.createXULElement("image");
  const tail=html("span","vesper-domain-tail");
  const host=html("bdi","vesper-domain-text");
  host.dir="ltr";
  label.setAttribute("aria-hidden","true");
  frame.append(image);
  tail.append(host);
  label.append(frame,tail);
  bar.querySelector(".urlbar-input-box").append(label);

  // Reuse only the icon Gecko already prepared for the selected tab.
  // Never turn a site address into a request to a favicon service.
  let previous="";
  function icon() {
    const next=tabs.selectedTab?.getAttribute("image") || "";
    if (previous===next) return;
    previous=next;
    image.removeAttribute("src");
    frame.removeAttribute("has-icon");
    if (/^(?:moz-remote-image:|page-icon:|moz-anno:favicon:|data:image\/)/i.test(next)) {
      // XUL images can hit Gecko's decoded image cache without a load
      // event. The fallback must not bleed through transparent favicons.
      frame.setAttribute("has-icon","");
      image.setAttribute("src",next);
    }
  }
  image.addEventListener("error",()=>{
    if (image.getAttribute("src")===previous) frame.removeAttribute("has-icon");
  });

  function domain() {
    const browser=tabs.selectedBrowser;
    if (!browser || !Services.prefs.getBoolPref(pref,true) ||
        bar.getAttribute("pageproxystate")!=="valid" || bar.searchMode ||
        browser.userTypedValue != null || browser.currentAuthPromptURI ||
        browser.browsingContext?.isDocumentPiP) return "";
    const uri=browser.currentURI;
    const value=displayDomain(uri);
    if (!value) return "";
    // Don't cover the editor on a redirect, authentication challenge, local
    // error/interstitial, pending target, or when it displays another origin.
    const shown=Services.io.newURI(bar.untrimmedValue);
    if (shown.userPass || shown.prePath !== uri.prePath ||
        browser.documentURI?.prePath !== uri.prePath) return "";
    return value;
  }
  function update() {
    let name="";
    try { name=domain(); } catch { /* A switching browser may have no URI yet. */ }
    if (host.textContent!==name) host.textContent=name;
    bar.toggleAttribute("vesper-domain",!!name);
    if (name) icon();
    else if (previous) {
      previous="";
      frame.removeAttribute("has-icon");
      image.removeAttribute("src");
    }
  }
  const changed=event=>{
    if (event.target===tabs.selectedTab && event.detail.changed.includes("image") &&
        bar.hasAttribute("vesper-domain")) icon();
  };
  const observer=new win.MutationObserver(update);
  observer.observe(bar,{attributes:true,attributeFilter:[
    "pageproxystate","searchmode","usertyping","focused","open"
  ]});
  tabs.tabContainer.addEventListener("TabAttrModified",changed);
  Services.prefs.addObserver(pref,update);
  update();
  return {
    update,
    destroy() {
      observer.disconnect();
      Services.prefs.removeObserver(pref,update);
      tabs.tabContainer.removeEventListener("TabAttrModified",changed);
    },
  };
}
