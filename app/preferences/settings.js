/* Vesper's native settings document. There is no content-script bridge.
 * Only registered internal actions and validated data can open a URL. */
window.VesperSettings = (() => {
  "use strict";
  const {themes,themeName}=ChromeUtils.importESModule("resource:///modules/vesper/Themes.sys.mjs");
  const {SearchService}=ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs");
  const {AddonManager}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const {AppConstants}=ChromeUtils.importESModule("resource://gre/modules/AppConstants.sys.mjs");
  const pref=Services.prefs;
  const root=document.documentElement;
  const topWin=()=>window.browsingContext.topChromeWindow;
  const id=name=>document.getElementById(name);
  const pages = {
    general:["General","M4 7h6m4 0h6M4 17h11m4 0h1M10 4v6m6 4v6"],
    appearance:["Appearance","m4 14 10-10c2.6-2.6 6.7.7 4.7 3.5L9 18m-5-4c-3 2 0 5-2 7 3 0 6 0 7-3l-5-4Z"],
    privacy:["Privacy","M12 3 4 6v5c0 5 3.5 8.3 8 10 4.5-1.7 8-5 8-10V6l-8-3Zm-3.5 9 2.4 2.4 4.9-5"],
    extensions:["Extensions","M9 4.5a2.5 2.5 0 1 1 5 0V6h4v4h1a2.5 2.5 0 0 1 0 5h-1v5H4v-5h1a2.5 2.5 0 0 0 0-5H4V6h5V4.5Z"],
    import:["Import browser data","M3 19V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Zm9-9v7m-3-3 3 3 3-3"],
    advanced:["Advanced","M3 6h9m6 0h3M3 12h2m6 0h10M3 18h10m6 0h2M12 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M5 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0m2 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0"],
    updates:["Updates","M20 7V3m0 4h-4M4 17v4m0-4h4M20 7a9 9 0 0 0-16 2M4 17a9 9 0 0 0 16-2"],
    about:["About Vesper","M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.4"],
    guide:["Vesper guide","M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2ZM9 9a3 3 0 1 1 4.5 2.6C12 12.5 12 13 12 14m0 3v.1"]
  };
  const host=()=>id("vesper-preferences");
  let current, section, nav, token=0, timer, extensionListener;
  let catalogRequest;
  let watchGlass,stopUpdateView;
  const h=(tag,cls="",content)=>{
    const el=document.createElementNS("http://www.w3.org/1999/xhtml",tag);
    if (cls) el.className=cls;
    if (content!=null) el.textContent=content;
    return el;
  };
  const icon=d=>{
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    const path=document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",d);
    svg.append(path);
    return svg;
  };
  const button=(label,cls,fn)=>{
    const el=h("button",cls,label);el.type="button";
    el.addEventListener("click",event=>{
      if (event.isTrusted && event.button===0) Promise.resolve().then(()=>fn(event,el)).catch(fail);
    });
    return el;
  };
  function note(message,error=false) {
    const status=id("vs-status");
    status.textContent=message;
    status.classList.toggle("error",error);
    status.hidden=false;
    clearTimeout(timer);
    timer=setTimeout(()=>{status.hidden=true;},error?6000:2800);
  }
  function fail(error) {
    console.error("Vesper settings",error);
    note("Couldn’t apply the change. Please try again.",true);
  }
  function group(label,desc="") {
    const area=h("section","vs-group");
    if (label) area.append(h("h2","",label));
    if (desc) area.append(h("p","summary",desc));
    const box=h("div","vs-box"); area.append(box);section.append(area);return box;
  }
  function words(title,desc) {
    const copy=h("div","vs-copy");copy.append(h("span","vs-name",title));
    if (desc) copy.append(h("span","vs-detail",desc));
    return copy;
  }
  function row(box,title,desc,control) {
    const wrap=h("div","vs-row");
    wrap.append(words(title,desc));
    if (control) wrap.append(control);
    box.append(wrap);return wrap;
  }
  function action(box,title,desc,fn,external=false) {
    const el=button("","vs-row interactive",fn);
    el.append(words(title,desc),icon(external?"M6 18 18 6M7 6h11v11":"m9 6 6 6-6 6"));
    box.append(el);return el;
  }
  function toggle(box,title,desc,value,update,locked=false) {
    const el=button("","vs-row interactive",async()=>{
      const next=el.getAttribute("aria-checked")!=="true";
      el.setAttribute("aria-checked",String(next));
      try { await update(next); }
      catch (err) { el.setAttribute("aria-checked",String(!next)); throw err; }
    });
    el.setAttribute("role","switch");
    el.setAttribute("aria-checked",String(value));
    el.disabled=locked;el.append(words(title,desc),h("span","vs-switch"));
    box.append(el);return el;
  }
  function setting(box,key,title,desc,after) {
    const el=toggle(box,title,desc,pref.getBoolPref(key,false),next=>{
      pref.setBoolPref(key,next);after?.(next);
    },pref.prefIsLocked(key));
    el.dataset.pref=key;
    return el;
  }
  function select(box,title,desc,options,value,apply,disabled=false) {
    const el=h("select");
    el.setAttribute("aria-label",title);
    for(const [id,label] of options){
      const o=h("option","",label);o.value=id;el.append(o);
    }
    el.value=value;el.disabled=disabled;
    el.addEventListener("change",async()=>{
      try { await apply(el.value); value=el.value; } catch(err){el.value=value;fail(err);}
    });
    row(box,title,desc,el);
    return el;
  }
  const go=name=>{ if (location.hash!=="#"+name) location.hash=name; else route(name); };
  const local=name=>go("vesper-"+name);
  const internal=address=>topWin().openTrustedLinkIn(address,"tab");
  function site(address) {
    const url=new URL(address);
    if (url.protocol!=="https:" || url.host!=="addons.mozilla.org" || url.username || url.password) return;
    topWin().openWebLinkIn(url.href,"tab");
  }
  const sheetTheme=()=>root.setAttribute("vesper-prefs-theme",themeName());
  const view=(name)=>section?.isConnected && current===name;
  function refresh(){return show(current);}
  function init() {
    const aside=h("aside");
    const back=button("","vs-back",()=>topWin().openTrustedLinkIn("about:newtab","current"));
    back.title="New tab";
    back.setAttribute("aria-label","New tab");
    back.append(icon("M20 12H4m7-7-7 7 7 7"),"New tab");
    const word=h("div","vs-brand");
    const logo=h("img");logo.src="chrome://browser/content/vesper/vesper.svg";logo.alt="";
    word.append(logo,h("span","","Vesper"));
    nav=h("nav");nav.setAttribute("aria-label","Vesper settings");
    for (const [name,[label,path]] of Object.entries(pages)) {
      if (name==="guide") continue;
      const item=button("","vs-nav",()=>local(name));
      item.dataset.page=name;
      item.append(icon(path),h("span","",label));
      item.title=label;
      item.setAttribute("aria-label",label);
      nav.append(item);
    }
    aside.append(back,word,nav);
    const area=h("div","vs-body");area.id="vs-body";
    const status=h("div");status.id="vs-status";status.hidden=true;status.setAttribute("role","status");
    host().append(aside,area,status);
    id("vesper-return").addEventListener("click",()=>local("advanced"));
    sheetTheme();
    pref.addObserver("vesper.theme",sheetTheme);
    extensionListener={};
    for (let key of ["onInstalled","onUninstalled","onEnabled","onDisabled"]) {
      extensionListener[key]=()=>{if(current==="extensions") refresh();};
    }
    AddonManager.addAddonListener(extensionListener);
    window.addEventListener("unload",()=>{
      catalogRequest?.abort();
      stopUpdateView?.();
      watchGlass?.disconnect();
      pref.removeObserver("vesper.theme",sheetTheme);
      AddonManager.removeAddonListener(extensionListener);
    },{once:true});
  }
  function general() {
    const start=group("When Vesper starts");
    let options=[];
    function startup(value,name,desc) {
      const item=button("","vs-row interactive",()=>{
        pref.setIntPref("browser.startup.page",value);
        pref.setBoolPref("browser.sessionstore.resume_from_crash",value===3);
        if (value===1) {
          pref.setStringPref("browser.startup.homepage","about:home");
          pref.setBoolPref("browser.sessionstore.resume_session_once",false);
        }
        for (const row of options) row.setAttribute("aria-checked",String(row===item));
        layout.parentElement.hidden=value!==3;
      });
      item.setAttribute("role","radio");item.setAttribute("aria-checked",String(value===3 ? pref.getIntPref("browser.startup.page")===3:pref.getIntPref("browser.startup.page")!==3));
      item.disabled=pref.prefIsLocked("browser.startup.page");item.dataset.start=value;
      item.append(words(name,desc),h("span","vs-radio"));options.push(item);start.append(item);
    }
    start.setAttribute("role","radiogroup");start.setAttribute("aria-label","When Vesper starts");
    startup(1,"Open the home page","Start fresh without reopening websites, including pinned tabs.");
    startup(3,"Continue where I left off","Reopen your tabs after closing Vesper or restarting your device.");
    const layout=group("");
    layout.parentElement.classList.add("vs-startup-layout");
    setting(layout,"vesper.keepWindowLayout","Keep separate windows",
      "By default, Vesper brings your tabs back in one window. Turn this on to restore your previous window layout.");
    layout.parentElement.hidden=pref.getIntPref("browser.startup.page",1)!==3;
    const performance=group("Memory");
    select(performance,"Sleep inactive tabs","Reload a sleeping page when you return. Vesper keeps pinned tabs, media, calls and edited forms awake.",
      [["0","Never"],["15","After 15 minutes"],["30","After 30 minutes"],["45","After 45 minutes"],["60","After 1 hour"],["120","After 2 hours"]],
      String(pref.getIntPref("vesper.sleepMinutes",45)),value=>pref.setIntPref("vesper.sleepMinutes",Number(value)),pref.prefIsLocked("vesper.sleepMinutes"));
    const search=group("Search");
    const provider=select(search,"Search engine","Used in the address bar and on new tabs.",[["","Loading…"]],"",async engine=>{
      const choice=SearchService.getEngineById(engine);
      if (!choice) throw new Error("Missing search engine");
      await SearchService.setDefault(choice,SearchService.CHANGE_REASON.USER);
    },true);
    Promise.all([SearchService.getVisibleEngines(),SearchService.getDefault()]).then(([engines,selected])=>{
      if (!provider.isConnected) return;
      provider.replaceChildren();
      for (const item of engines) {
        const opt=h("option","",item.name);opt.value=item.id;provider.append(opt);
      }
      provider.value=selected?.id||"";provider.disabled=false;
    }).catch(fail);
    setting(search,"browser.urlbar.suggest.history","Suggest recently visited pages","Use local history and bookmarks while you type.",enabled=>{
      pref.setBoolPref("browser.urlbar.suggest.bookmark",enabled);
    });
    setting(search,"browser.search.suggest.enabled","Online search suggestions","Send what you type in the address bar to your search engine.",enabled=>{
      pref.setBoolPref("browser.urlbar.suggest.searches",enabled);
    });
    const main=group("Browser");
    action(main,"Import browser data","Bring bookmarks, history and tabs from Comet, Chrome or an earlier Vesper.",()=>local("import"));
    action(main,"Translate on this device","Manage languages. Downloaded packs work offline.",()=>go("translations"));
    if (AppConstants.platform==="win") action(main,"Default browser","Choose Vesper Browser in Windows Default apps.",()=>{
      if (!ChromeUtils.importESModule("resource:///modules/vesper/Platform.sys.mjs").defaults(topWin())) note("Open Windows Settings → Apps → Default apps and choose Vesper Browser.",true);
    },true);
  }
  function appearance() {
    const palette=group("Theme");
    const grid=h("div","vs-swatches");
    palette.classList.add("nobox");
    const selected=themeName();
    for (const [name,[label,color]] of Object.entries(themes)) {
      const tile=button("","vs-swatch",()=>{
        pref.setStringPref("vesper.theme",name);
        sheetTheme();
        for (const s of grid.children) s.setAttribute("aria-pressed",String(s===tile));
        material();
      });
      tile.dataset.theme=name;
      tile.setAttribute("aria-pressed",String(selected===name));
      const swatch=h("span","mini");
      swatch.setAttribute("aria-hidden","true");
      swatch.style.setProperty("--shade",color);
      const bar=h("span","bar");
      bar.append(h("span","mini-tab"),h("span","mini-url"));
      const sites=h("span","mini-sites");
      for (let i=0;i<5;i++) sites.append(h("span"));
      swatch.append(bar,h("span","canvas"),sites);
      const caption=h("span","vs-label",label);
      const check=h("span","mini-check");
      check.append(icon("M5.5 12.5 10 17 19 7"));
      tile.append(swatch,caption,check);grid.append(tile);
    }
    palette.append(grid);
    const glass=group("Glass");
    const range=h("input","vs-tint");
    range.type="range";range.min="5";range.max="85";range.value=pref.getIntPref("vesper.tint",42);
    range.setAttribute("aria-label","Background shade");
    const number=h("span","vs-number",range.value+"%");
    const meter=h("div","meter");meter.append(range,number);
    const shade=row(glass,"Background shade","",meter);
    const copy=shade.querySelector(".vs-copy"), info=h("span","vs-detail");copy.append(info);
    function material(){
      const native=topWin().document.documentElement.getAttribute("vesper-material");
      const active=themeName()==="glass";
      glass.parentElement.hidden=!active;
      range.disabled=!active || native==="solid";
      info.textContent= native==="acrylic" ? "Windows Acrylic blurs what’s behind Home." : native==="blur" ? "Using Windows blur where supported. The effect varies by Windows version." :
        native==="compositor" ? "Your window manager controls the blur." :
        AppConstants.platform==="win" ? "Windows blur is unavailable. Check Transparency effects, contrast themes and battery saver. Vesper stays solid until the effect is available." :
        "Your desktop is using a solid background.";
    }
    material();
    watchGlass=new MutationObserver(material);
    watchGlass.observe(topWin().document.documentElement,{attributes:true,attributeFilter:["vesper-material"]});
    if (AppConstants.platform==="win") action(glass,"Windows transparency settings",
      "Open Colors in Windows Personalization. Turn on Transparency effects and return to Vesper.",()=>{
      if (!ChromeUtils.importESModule("resource:///modules/vesper/Platform.sys.mjs").colors(topWin())) note("Open Windows Settings → Personalization → Colors.",true);
    },true);
    range.addEventListener("input",()=>{
      number.textContent=range.value+"%";
      pref.setIntPref("vesper.tint",Number(range.value));
    });
    const look=group("Window");
    setting(look,"vesper.frame","Rounded page frame","Keep a narrow border around websites.");
    setting(look,"vesper.clock","Clock and date","Show the time above the search field on Home.");
    setting(look,"vesper.showShortcuts","Shortcuts","Show your saved shortcuts below the search field.");
    setting(look,"vesper.compactAddress","Show only the domain","Select the address bar to see and copy the full URL.");
    setting(look,"media.videocontrols.picture-in-picture.video-toggle.enabled","Show the video pop-out button","Picture-in-Picture is also available with Ctrl + Shift + ].");
    setting(look,"vesper.reduceMotion","Reduce motion","Limit animations even when Windows allows them.");
    select(look,"Bookmarks bar","", [["never","Hidden"],["newtab","New tabs only"],["always","Always"]],
      pref.getStringPref("browser.toolbars.bookmarks.visibility","never"),value=>pref.setStringPref("browser.toolbars.bookmarks.visibility",value));
    setting(look,"vesper.bookmarkIcons","Bookmark icons only","Keep folder names. Point at an icon to see the full title.");
    action(look,"Customize toolbar","Choose where buttons and extensions appear.",()=>topWin().gCustomizeMode.enter(),true);
  }
  function privacy() {
    const box=group("Protection");
    const category=pref.getStringPref("browser.contentblocking.category");
    const opts=[["strict","Strict"],["standard","Standard"]];if(category==="custom")opts.push(["custom","Custom"]);
    select(box,"Tracking protection","Strict blocks known trackers, fingerprinting scripts and cross-site tracking cookies.",opts,category,mode=>{
      pref.setStringPref("browser.contentblocking.category",mode);
      note("Reload open websites to use the new protection level.");
    },pref.prefIsLocked("browser.contentblocking.category"));
    setting(box,"privacy.globalprivacycontrol.enabled","Global Privacy Control","Ask websites not to sell or share your information.");
    setting(box,"dom.security.https_only_mode","HTTPS-Only Mode","Ask before loading a site over an insecure connection.");
    action(box,"Site permissions","Control access to your camera, microphone, location and notifications.",()=>go("permissionsData"));
    const data=group("Local data");
    setting(data,"places.history.enabled","Remember browsing history","History stays in this profile. Private windows are excluded.");
    setting(data,"signon.rememberSignons","Offer to save passwords","Use the built-in password manager.");
    action(data,"Passwords","Review saved logins or import a password file.",()=>internal("about:logins"),true);
    action(data,"Clear browsing data","Choose a time range and the data you want to delete.",()=>topWin().document.getElementById("Tools:Sanitize").doCommand());
    action(data,"Advanced privacy controls","Cookies, site exceptions, tracking protection and secure DNS.",()=>go("privacy"));
    const reporting=group("Data collection");
    row(reporting,"Browser analytics","Vesper disables usage reporting and sponsored suggestions. Security checks and add-on updates still use the network.",h("span","tag","Off"));
  }
  async function extensions(rev) {
    const catalog=ChromeUtils.importESModule("resource:///modules/vesper/Catalog.sys.mjs");
    const get=group("Find extensions","Searches go to addons.mozilla.org only when you submit them. Vesper asks before installing an extension.");
    const bar=h("div","vs-row vs-query");
    const input=h("input","vs-field");
    input.type="search";input.placeholder="Search extensions";input.maxLength=128;
    input.setAttribute("aria-label",input.placeholder);
    input.autocomplete="off";input.spellcheck=false;
    const start=button("Search","vs-primary",()=>find(input.value));
    const busy=h("div","vs-results");busy.setAttribute("aria-live","polite");busy.hidden=true;
    const output=h("div","vs-result-list");
    input.addEventListener("keydown",event=>{
      if (event.key==="Enter" && event.isTrusted && !event.isComposing && !event.repeat) {
        event.preventDefault();find(input.value).catch(fail);
      }
    });
    input.addEventListener("input",()=>{
      catalogRequest?.abort();
      busy.hidden=true;output.replaceChildren();
      ubo.hidden=ids.has(catalog.blocker);
    });
    bar.append(input,start);get.append(bar,busy,output);
    const ids=new Set();
    const valid=()=>view("extensions") && rev===token;
    function renderResult(raw){
      const item=catalog.listing(raw);
      if (!item) return;
      const installed=ids.has(item.id);
      const group=h("div","vs-actions");
      const more=button("Details","vs-mini-link",()=>site(item.details));
      more.title="Open the listing on addons.mozilla.org";group.append(more);
      if (installed) group.append(h("span","tag","Installed"));
      else if (!item.reviewOnly) {
        const add=button("Add","vs-primary",async()=>{
          add.disabled=true;
          try {
            if (await catalog.requestInstall(window,raw)) {
              if (valid()) note("Review the extension and its permissions in the toolbar.");
            }
          } finally {
            setTimeout(()=>{if (add.isConnected) add.disabled=false;},1200);
          }
        });
        add.setAttribute("aria-label","Add "+item.name);
        group.append(add);
      }
      const label=item.author+"  ·  "+item.version+(item.recommended?"  ·  Recommended":"");
      const result=row(output,item.name,label,group);
      if (item.recommended) result.querySelector(".vs-detail").title="Recommended by the Add-ons catalog";
      if (item.id===catalog.blocker) ubo.hidden=true;
    }
    async function find(value,exactBlocker=false) {
      if (!valid()) return;
      const q=String(value).trim().slice(0,128);
      if (!q) {input.focus();return;}
      catalogRequest?.abort();
      const request=catalogRequest=new AbortController();
      input.value=q;
      ubo.hidden=ids.has(catalog.blocker);
      busy.hidden=false;busy.textContent="Searching…";
      output.replaceChildren();
      bar.scrollIntoView({block:"nearest"});
      try {
        const entries=await catalog.search(q,{exactBlocker,signal:request.signal});
        if (!valid() || request.signal.aborted) return;
        if (!entries.length) {busy.textContent="No matching extensions found. Try a different name.";return;}
        for (const entry of entries) renderResult(entry);
        busy.hidden=true;
      } catch {
        if (!valid() || request.signal.aborted) return;
        busy.textContent="Couldn’t load the catalog. Check your connection or browse the website below.";
      }
    }
    const ubo=action(get,"uBlock Origin","Find the full content blocker by Raymond Hill.",()=>find("uBlock Origin",true));
    ubo.dataset.catalog="ublock";
    action(get,"Browse the catalog website","addons.mozilla.org",()=>site("https://addons.mozilla.org/firefox/extensions/"),true);
    const list=group("Installed");
    const open=()=>topWin().BrowserAddonUI.openAddonsMgr("addons://list/extension");
    const all=(await AddonManager.getAddonsByTypes(["extension"])).filter(a=>!a.hidden&&!a.isSystem&&!a.isBuiltin);
    if (!view("extensions") || rev!==token) return;
    for (const ext of all.sort((a,b)=>a.name.localeCompare(b.name))) {
      ids.add(ext.id);
      if (ext.id===catalog.blocker) ubo.hidden=true;
      toggle(list,ext.name,ext.version,ext.isActive,enabled=>enabled?ext.enable():ext.disable(),
        !(ext.permissions & (ext.isActive ? AddonManager.PERM_CAN_DISABLE : AddonManager.PERM_CAN_ENABLE)));
    }
    action(list,"Manage extensions",all.length?"Permissions, updates, shortcuts and removal.":"No extensions installed yet.",open,true);
    const other=JSON.parse(pref.getStringPref("vesper.import.extensions","[]"));
    if (Array.isArray(other)&&other.length) {
      const picks=group("From your old browser","Find a compatible edition for Vesper. Check the author and permissions before installing.");
      for (const name of other) if (typeof name==="string") {
        const exact=/^ublock( origin)?( lite)?$/i.test(name);
        if (exact && ids.has(catalog.blocker)) continue;
        action(picks,name,exact?"Find uBlock Origin":"Search the catalog for this name",()=>find(exact?"uBlock Origin":name,exact));
      }
      if (!picks.childElementCount) picks.parentElement.hidden=true;
    }
  }
  function advanced() {
    const box=group("Detailed settings");
    for(const [name,target] of [["Search engines and shortcuts","search"],["Privacy and security","privacy"],
      ["Passwords and autofill","passwordsAutofill"],["Fonts, colors and zoom","appearance"],
      ["Downloads","downloads"],["Tabs and browsing","tabsBrowsing"],["Accessibility","accessibility"],
      ["Languages","languages"],["Translation packs","translations"],["Site permissions and data","permissionsData"]]) {
      action(box,name,"",()=>go(target));
    }
    const tools=group("Browser tools");
    action(tools,"Troubleshooting information","",()=>internal("about:support"),true);
    action(tools,"Advanced configuration","",()=>internal("about:config"),true);
  }
  function guide() {
    const tabs=group("Tabs and shortcuts");
    row(tabs,"Find an open tab","Press Ctrl + Shift + A or choose All tabs → Search tabs. Filter by site, title, tab group, audio or sleeping tabs. Use the arrow keys and Enter to switch.");
    row(tabs,"Copy the full address","Press Ctrl + L, then Ctrl + C. To always see full addresses, turn off Show only the domain in Appearance.");
    row(tabs,"Edit Home","Use the plus button to add a shortcut. Right-click a shortcut to rename or remove it. Drag to rearrange.");
    row(tabs,"Change the volume","Select a tab and click the speaker in the toolbar. The slider changes audio and video on that tab. Reset restores the site’s levels.");
    row(tabs,"Pop out a video","Press Ctrl + Shift + ] while a video is playing. You can also turn on the floating video button in Appearance.");
    row(tabs,"Move or resize the window","Drag the open space next to the tabs. Double-click there to maximize or restore the window. Press F11 to toggle fullscreen.");
    action(tabs,"Choose what opens at startup","Start with Home or restore the previous session. Ctrl + Shift + T reopens a closed tab.",()=>local("general"));
    const features=group("Make Vesper yours");
    action(features,"Bring your data over","Close the other browser first. Choose a profile and review which data to copy. You’ll need to sign in again on websites.",()=>local("import"));
    action(features,"Install extensions","Click the puzzle piece, then Add to find extensions like uBlock Origin. Check the author and permissions before installing.",()=>local("extensions"));
    action(features,"Translate a page","Choose Translate Page in the menu. Vesper downloads language files the first time and translates on this device.",()=>go("translations"));
    action(features,"Use Glass",AppConstants.platform==="win"?
      "Choose Glass, then enable Transparency effects under Windows Settings → Personalization → Colors. Windows can turn off acrylic in high contrast or battery saver. The strongest support is on Windows 11 version 22H2 or newer.":
      "Choose Glass and adjust Background shade. The blur is provided by the desktop compositor.",()=>local("appearance"));
    const care=group("Maintenance");
    action(care,"Updates","Check for signed Windows releases and see what changed.",()=>local("updates"));
    action(care,"Privacy and site permissions","Manage cookies, site permissions and tracking protection.",()=>local("privacy"));
  }
  function about() {
    const box=group("Vesper @@VERSION@@  ·  "+(AppConstants.platform==="win"?"Windows x64":"Linux x64"));
    const logo=h("img","vs-mark");logo.src="chrome://browser/content/vesper/vesper.svg";logo.alt="";
    row(box,"Gecko "+Services.appinfo.version,"An independent desktop browser with a native tab strip, local translation and signed WebExtensions.",logo);
    action(box,"Updates","Check for a new version of Vesper.",()=>local("updates"));
    action(box,"Replay introduction","",()=>ChromeUtils.importESModule("resource:///modules/vesper/Welcome.sys.mjs").show(topWin(),true));
    action(box,"Vesper guide","",()=>local("guide"));
    action(box,"Troubleshooting information","",()=>internal("about:support"),true);
    action(box,"Open-source licenses","",()=>internal("about:license"),true);
    const credits=group("Credits");
    row(credits,"The Rocky Mountains, Lander’s Peak","Albert Bierstadt, 1863. The Metropolitan Museum of Art, New York.");
    row(credits,"Lake Braies","Photography by Luca Bravo.");
  }
  function updates() {
    const {render}=ChromeUtils.importESModule("resource:///modules/vesper/UpdateUI.sys.mjs");
    stopUpdateView=render({window,document,topWin,section,h,button,icon,group,row,action});
  }
  async function show(page) {
    stopUpdateView?.();
    stopUpdateView=null;
    watchGlass?.disconnect();
    watchGlass=null;
    catalogRequest?.abort();
    catalogRequest=null;
    const rev=++token;
    current=page;
    for (const item of nav.children) {
      if (item.dataset.page===(page==="guide"?"about":page)) item.setAttribute("aria-current","page");
      else item.removeAttribute("aria-current");
    }
    const area=id("vs-body");area.replaceChildren();
    section=h("section","vs-pane");
    area.append(section);
    section.append(h("h1","",pages[page][0]));
    area.scrollTop=0;
    id("vs-status").hidden=true;
    if (page==="import") {
      const {render}=ChromeUtils.importESModule("resource:///modules/vesper/ImportUI.sys.mjs");
      await render({document,window,section,h,group,row,words,action,button,toggle,select,note,local,topWin,refresh});
    } else await ({general,appearance,privacy,extensions,advanced,updates,about,guide})[page](rev);
  }
  function route(category) {
    if (!nav) init();
    let name=(category||location.hash.slice(1)||"").replace(/^pane/,"");
    if (name) name=name[0].toLowerCase()+name.slice(1);
    const alias={"":"general",general:"general",sync:"general",home:"general",about:"about",
      ai:"privacy",experimental:"advanced",moreFromMozilla:"about",profiles:"general",browserIcon:"appearance"};
    const pane = Object.hasOwn(alias,name)?alias[name]:name.startsWith("vesper-")?name.slice(7):"";
    const ours=!!pane && Object.hasOwn(pages,pane);
    root.toggleAttribute("vesper-panel",ours);
    host().hidden=!ours;
    if (!ours) {stopUpdateView?.();stopUpdateView=null;catalogRequest?.abort();watchGlass?.disconnect();current="";return false;}
    if (category && location.hash!=="#vesper-"+pane) {
      history.pushState(null,"","#vesper-"+pane);
    }
    show(pane).catch(fail);
    return true;
  }
  return {route};
})();
