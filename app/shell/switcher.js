/* Native, transient tab search. Only constructed when requested. */
window.VesperSwitcher = (() => {
  const id = name => document.getElementById(name);
  const html = (name,cls,value) => {
    const node = document.createElementNS("http://www.w3.org/1999/xhtml",name);
    if (cls) node.className = cls;
    if (value) node.textContent = value;
    return node;
  };
  let panel, query, list, filters, count, blank;
  let filter="all", entries=[], matches=[], index=-1, listener, frame=0, append=0;
  let search, collect, displaySite, isPrivate;
  const windows = () => [window,...Array.from(Services.wm.getEnumerator("navigator:browser"))
    .filter(w => w !== window)];
  function choose(i,scroll=true) {
    if (!matches.length) return;
    index=(i+matches.length)%matches.length;
    while (list.children.length<=index) batch();
    const old=list.querySelector('[aria-selected="true"]');
    if (old) old.setAttribute("aria-selected","false");
    const option=list.children[index];
    option.setAttribute("aria-selected","true");
    query.setAttribute("aria-activedescendant",option.id);
    if (scroll) option.scrollIntoView({block:"nearest",behavior:"instant"});
  }

  function switchTo(i) {
    const item=matches[i];
    if (!item) return;
    const {win,tab}=item;
    if (win.closed || win.isClosing || !tab.isConnected || tab.closing ||
        tab.hidden || isPrivate(win)!==isPrivate(window)) {refresh();return;}
    panel.close();
    if (win.windowState===win.STATE_MINIMIZED) win.restore();
    win.gBrowser.selectedTab=tab;
    win.focus();
    if (win.isBlankPageURL?.(tab.linkedBrowser.currentURI.spec)) win.gURLBar.focus();
    else tab.linkedBrowser.focus();
  }
  function batch() {
    window.cancelAnimationFrame(append);
    append=0;
    const first=list.children.length;
    const end=Math.min(matches.length,first+40);
    const frag=document.createDocumentFragment();
    for(let i=first;i<end;i++) {
      const item=matches[i];
      const option=html("div","vs-tab-item");
      option.dataset.index=String(i);
      option.id="vs-tab-match-"+i;
      option.setAttribute("role","option");
      option.setAttribute("aria-selected","false");
      option.setAttribute("aria-posinset",String(i+1));
      option.setAttribute("aria-setsize",String(matches.length));
      const badge=html("span","vs-tab-icon");
      const fallback=()=>{badge.textContent=Array.from(item.site||item.title)[0]?.toUpperCase()||"V";};
      if(item.icon) {
        const image=html("img");
        image.alt="";
        image.addEventListener("error",fallback,{once:true});
        image.src=item.icon;
        badge.append(image);
      } else fallback();
      const text=html("span","vs-tab-label");
      const title=html("strong","",item.title);
      title.dir="auto";
      text.append(title);
      const detail=[item.site,item.group,item.win!==window?"Window "+item.number:""].filter(Boolean);
      if (detail.length) text.append(html("small","",detail.join("  ·  ")));
      option.append(badge,text);
      const info=[item.current && "Current",item.audio && (item.tab.muted?"Muted":"Playing"),
          item.pinned && "Pinned",item.sleeping && "Sleeping"].filter(Boolean);
      if(info.length) option.append(html("span","vs-tab-state",info.join(" · ")));
      frag.append(option);
    }
    list.append(frag);
    // Keep the rest as lightweight matches until the user scrolls.
    // Keyboard selection can materialize another batch synchronously.
  }
  function render(keep=false) {
    const prior=keep && matches[index]?.tab;
    matches=search(entries,query.value,filter);
    list.replaceChildren();
    count.textContent=matches.length+(matches.length===1?" tab":" tabs");
    list.hidden=!matches.length;
    blank.hidden=!!matches.length;
    blank.textContent=query.value.trim() ? "No matching tabs" :
      filter==="audio" ? "No tabs with audio" : filter==="sleeping" ? "No sleeping tabs" :
      filter==="pinned" ? "No pinned tabs" : "No open tabs";
    query.removeAttribute("aria-activedescendant");
    index=-1;
    batch();
    choose(Math.max(0,prior ? matches.findIndex(x=>x.tab===prior) : 0));
  }
  function refresh() {
    frame=0;
    if (!panel.open) return;
    entries=collect(window,windows(),isPrivate,displaySite);
    render(true);
  }
  function queue() {
    if (!frame) frame=window.requestAnimationFrame(refresh);
  }
  function clear() {
    listener?.abort();
    listener=null;
    window.cancelAnimationFrame(frame);
    window.cancelAnimationFrame(append);
    frame=append=0;
    query.value="";
    entries=[];matches=[];index=-1;
    list.replaceChildren();
    query.removeAttribute("aria-activedescendant");
  }
  function setFilter(btn) {
    for(const other of filters.querySelectorAll("button"))
      other.setAttribute("aria-pressed",String(other===btn));
    filter=btn.dataset.filter;
  }
  function setup() {
    ({searchTabs:search,collectTabs:collect}=ChromeUtils.importESModule("resource:///modules/vesper/TabSearch.sys.mjs"));
    ({displayDomain:displaySite}=ChromeUtils.importESModule("resource:///modules/vesper/Address.sys.mjs"));
    const {PrivateBrowsingUtils}=ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
    isPrivate=w=>PrivateBrowsingUtils.isWindowPrivate(w);
    panel=id("vesper-switcher");query=id("vs-tab-query");list=id("vs-tab-results");
    filters=id("vs-tab-filters");count=id("vs-tab-count");blank=id("vs-tab-empty");
    query.addEventListener("input",()=>render());
    query.addEventListener("keydown",event=>{
      if(event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
      if(event.key==="ArrowDown") choose(index+1);
      else if(event.key==="ArrowUp") choose(index-1);
      else if(event.key==="Enter") switchTo(index);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    for(const btn of filters.querySelectorAll("button")) btn.addEventListener("click",()=>{
      setFilter(btn);render();query.focus();
    });
    panel.querySelector(".vs-tab-dismiss").addEventListener("click",()=>panel.close());
    list.addEventListener("scroll",()=>{
      if (!append && panel.open && list.children.length<matches.length &&
          list.scrollTop+list.clientHeight>list.scrollHeight-550)
        append=window.requestAnimationFrame(batch);
    },{passive:true});
    list.addEventListener("pointermove",e=>{
      const row=e.target.closest(".vs-tab-item");
      if (row && index!==Number(row.dataset.index) && (e.movementX || e.movementY))
        choose(Number(row.dataset.index),false);
    });
    list.addEventListener("click",e=>{
      const row=e.target.closest(".vs-tab-item");
      if (row && e.button===0) switchTo(Number(row.dataset.index));
    });
    panel.addEventListener("click",e=>{
      if (e.target!==panel) return;
      const r=panel.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) panel.close();
    });
    panel.addEventListener("close",()=>{if (!panel.open) clear();});
    window.addEventListener("unload",clear,{once:true});
  }
  function open() {
    if (id("welcome")?.open || window.closed || !window.gBrowser) return false;
    if (!panel) setup();
    if (panel.open) {panel.close();return true;}
    clear();
    PanelUI.hide();
    window.gURLBar.view?.close();
    setFilter(filters.querySelector("button"));
    listener=new AbortController();
    const {signal}=listener;
    for (const w of windows()) {
      if(w.closed || !w.gBrowser || isPrivate(w)!==isPrivate(window)) continue;
      for(const type of ["TabOpen","TabClose","TabPinned","TabUnpinned","TabSelect","TabMove","TabShow","TabHide"])
        w.gBrowser.tabContainer.addEventListener(type,queue,{signal});
      w.gBrowser.tabContainer.addEventListener("TabAttrModified",e=>{
        if(e.detail.changed.some(x=>["label","image","pending","soundplaying","muted"].includes(x))) queue();
      },{signal});
      if(w!==window) w.addEventListener("unload",queue,{signal});
    }
    panel.showModal();
    refresh();
    query.focus({preventScroll:true});
    return true;
  }
  return {open};
})();
