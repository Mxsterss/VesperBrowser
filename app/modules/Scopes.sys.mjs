/* Shared search controls for Home and the native Firefox URL bar. */
const choices=[
  ["search","Search","M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6"],
  ["tabs","Tabs","M3 5h18v14H3z M4 9h16M9 5v4"],
  ["bookmarks","Bookmarks","M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z"],
  ["history","History","M3 12a9 9 0 1 0 2.64-6.36L3 8m0-5v5h5m4-1v5l3 2"],
];
export function createScopes(doc,change) {
  const h=tag=>doc.createElementNS("http://www.w3.org/1999/xhtml",tag);
  const scope=h("div");
  scope.className="vesper-scopes";
  scope.setAttribute("role","group");
  scope.setAttribute("aria-label","Search in");
  function mark(mode) {
    for (const el of scope.children) el.setAttribute("aria-pressed",String(mode===el.dataset.scope));
  }
  for (const [key,label,path] of choices) {
    const button=h("button");
    button.type="button";button.dataset.scope=key;button.tabIndex=-1;
    const icon=doc.createElementNS("http://www.w3.org/2000/svg","svg");
    icon.setAttribute("viewBox","0 0 24 24");icon.setAttribute("aria-hidden","true");
    const line=doc.createElementNS(icon.namespaceURI,"path");
    line.setAttribute("d",path);
    icon.append(line);
    const text=h("span");text.textContent=label;
    button.append(icon,text);
    button.title=label;
    button.setAttribute("aria-label",label);
    button.addEventListener("mousedown",e=>{e.preventDefault();e.stopPropagation();});
    button.addEventListener("click",e=>{
      if (!e.isTrusted || e.button!==0) return;
      e.stopPropagation();
      change(key);
    });
    scope.append(button);
  }
  mark("search");
  return {scope,mark};
}

export function attachUrlbar(win) {
  const {UrlbarShared}=ChromeUtils.importESModule("chrome://browser/content/urlbar/UrlbarShared.mjs");
  const source=UrlbarShared.RESULT_SOURCE;
  const keys={tabs:source.TABS,bookmarks:source.BOOKMARKS,history:source.HISTORY};
  const url=win.gURLBar;
  const list=url.querySelector(".urlbarView-results");
  if (!list || url.querySelector(".vesper-scopes")) return;
  const {scope,mark}=createScopes(win.document,async key=>{
    const browser=win.gBrowser.selectedBrowser;
    const valid=url.getAttribute("pageproxystate")==="valid";
    if (valid) {
      url.value="";
      browser.userTypedValue="";
      url.setPageProxyState("invalid");
    }
    const mode=key==="search"?null:{source:keys[key],isPreview:false,entry:"searchbutton"};
    await url.setSearchMode(mode,browser);
    if (win.closed || browser!==win.gBrowser.selectedBrowser) return;
    mark(key);
    url.focus();
    url.startQuery({allowAutofill:false});
  });
  list.before(scope);
  const update=()=>{
    if (!url.hasAttribute("open")) return;
    const selected=url.searchMode?.source;
    mark(Object.keys(keys).find(key=>keys[key]===selected)||"search");
  };
  const observer=new win.MutationObserver(update);
  observer.observe(url,{attributes:true,attributeFilter:["searchmode","open","usertyping"]});
  url.addEventListener("input",update);
  win.addEventListener("unload",()=>observer.disconnect(),{once:true});
}
