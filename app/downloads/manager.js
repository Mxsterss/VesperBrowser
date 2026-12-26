// Chrome-only code. Preserve Places' lazy rows, native command checks,
// danger prompts, file opening, private download scope and keyboard support.
(() => {
  "use strict";
  if (document.documentURI!=="about:downloads") return;
  const {themeName}=ChromeUtils.importESModule("resource:///modules/vesper/Themes.sys.mjs");
  const root=document.documentElement;
  const $=s=>document.getElementById(s);
  const HTML="http://www.w3.org/1999/xhtml", SVG="http://www.w3.org/2000/svg";
  const paths={
    folder:"M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18",
    search:"M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15 15l5 5",
    pause:"M9 5v14M15 5v14",
    resume:"M7 5 18 12 7 19Z",
    retry:"M4 10a8 8 0 1 1 1 7M4 4v6h6",
    cancel:"M6 6l12 12M6 18 18 6",
    open:"M13 4h7v7M20 4 10 14M9 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3",
    clear:"M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6m4-6v6",
    tray:"M5 10 2.5 15v4A1.5 1.5 0 0 0 4 20.5h16a1.5 1.5 0 0 0 1.5-1.5v-4L19 10M3 15h5l1.5 2h5l1.5-2h5",
    arrow:"M12 2.5v10M8.5 9 12 12.5 15.5 9",
  };
  function icon(name) {
    const svg=document.createElementNS(SVG,"svg");
    svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
    const path=document.createElementNS(SVG,"path");path.setAttribute("d",paths[name]);
    svg.append(path);
    return svg;
  }
  function theme(){
    root.setAttribute("vesper-prefs-theme",themeName());
    root.toggleAttribute("vs-download-motion",!Services.prefs.getBoolPref("vesper.reduceMotion",false));
  }
  theme();
  function group(download) {
    if (download.succeeded) return "done";
    if (!download.stopped || (download.canceled && download.hasPartialData && !download.error)) return "active";
    return "other";
  }
  function error(text) {
    $("vs-files-error").textContent=text;
    $("vs-files-error").hidden=!text;
  }
  function decorate(item) {
    if (!item._shell?.active) return;
    const shell=item._shell, file=shell.download;
    const guarded=!!(file.hasBlockedData || file.error?.becauseBlocked ||
      file.error?.becauseBlockedByReputationCheck || file.error?.becauseBlockedByParentalControls ||
      file.error?.becauseBlockedByPolicy);
    let controls=item.querySelector(".vs-file-actions");
    if (guarded) {
      // Blocked and potentially dangerous downloads always use the full
      // native explanation, badge and explicit resolution flow.
      controls?.remove();
      item.removeAttribute("vs-custom-actions");
      return;
    }
    const commands=[];
    const add=(action,label,command)=>{
      const cmd="downloadsCmd_"+command;
      if (shell.isCommandEnabled(cmd)) commands.push([action,label,cmd]);
    };
    if (file.succeeded) {
      add("open","Open file","open");
      add("folder","Show in folder","show");
    } else if (group(file)==="active") {
      if (file.stopped) add("resume","Resume","pauseResume");
      else add("pause","Pause","pauseResume");
      add("cancel","Cancel download","cancel");
    } else {
      add("retry","Retry","retry");
    }
    if (!commands.length) {
      controls?.remove();
      item.removeAttribute("vs-custom-actions");
      return;
    }
    const key=commands.map(c=>c[0]).join(" ");
    if (controls?.dataset.actions===key) return;
    if (!controls) {
      controls=document.createElementNS(HTML,"div");
      controls.className="vs-file-actions";
      item.append(controls);
    }
    controls.dataset.actions=key;
    controls.replaceChildren();
    for (const [name,label,cmd] of commands) {
      const button=document.createElementNS(HTML,"button");
      button.type="button";button.dataset.action=name;
      button.title=label;button.setAttribute("aria-label",label);
      button.append(icon(name));
      button.addEventListener("click",event=>{
        event.stopPropagation();
        if (event.detail>1 || !item.isConnected || !shell.isCommandEnabled(cmd)) return;
        if (file.hasBlockedData || file.error?.becauseBlocked) return;
        try { shell.doCommand(cmd); } catch { error("Vesper couldn’t complete that action."); }
      });
      button.addEventListener("dblclick",e=>e.stopPropagation());
      button.addEventListener("keydown",e=>e.stopPropagation());
      button.addEventListener("keypress",e=>e.stopPropagation());
      controls.append(button);
    }
    item.setAttribute("vs-custom-actions","");
  }

  window.addEventListener("DOMContentLoaded",()=>{
    const list=$("downloadsListBox"), search=$("vs-files-query"), empty=$("vs-files-empty");
    const filters=Array.from($("vs-files-filters").children);
    const isPrivate=PrivateBrowsingUtils.isContentWindowPrivate(window);
    const confirm=$("vs-files-confirm"), clear=$("vs-files-clear");
    const art=$("vs-files-art");
    $("vs-download-header").hidden=false;
    $("vs-files-private").hidden=!isPrivate;
    $("vs-files-folder").prepend(icon("folder"));
    clear.prepend(icon("clear"));
    $("vs-files-find").prepend(icon("search"));
    art.append(icon("tray"),icon("arrow"));
    let frame=0, filter="all", current="", refreshList=false, loaded=false;
    const updates=new Set();
    function schedule(refresh=false) {
      refreshList ||= refresh;
      if (!frame) frame=requestAnimationFrame(render);
    }
    function render(){
      frame=0;
      const view=list._placesView;
      if (!view) return;
      if (refreshList) {
        refreshList=false;
        const term=search.value.trim().toLowerCase();
        const key=filter+"\t"+term;
        if (current!==key) {
          if (current) { list.clearSelection(); list.scrollTop=0; }
          current=key;
        }
        let count=0, active=0;
        for (const row of list.children) {
          const shell=row._shell;
          if (!shell) continue;
          const status=group(shell.download);
          if (status==="active") active++;
          const visible=(filter==="all" || filter===status) && (!term || shell.matchesSearchTerm(term));
          if (row.hidden===visible) row.hidden=!visible;
          if (visible) count++;
        }
        view._ensureVisibleElementsAreActive(true);
        clear.disabled=!view.isCommandEnabled("downloadsCmd_clearDownloads");
        if (clear.disabled) confirm.hidden=true;
        const message=count+" "+(count===1 ? "download":"downloads")+
          (filter==="all" && !term && active ? "  ·  "+active+" in progress":"");
        if ($("vs-files-info").textContent!==message) $("vs-files-info").textContent=message;
        $("vs-files-info").hidden=count===0;
        empty.hidden=count>0 || !loaded;
        root.toggleAttribute("vs-files-no-results",!count);
        if (!count) {
          const filtered=filter!=="all" || !!term;
          empty.querySelector("h2").textContent=filtered ? "No matching downloads" : "No downloads yet";
          empty.querySelector("p").textContent=filtered ? "Try a different name or filter." :
            isPrivate ? "Private downloads appear here until you close your private windows." : "Files you download will appear here.";
          $("vs-files-reset").hidden=!filtered;
        }
      }
      for (const item of updates) if (item.isConnected) decorate(item);
      updates.clear();
    }
    // Work on state transitions and list changes only. Progress is updated
    // by the native row. Do not re-scan large histories on each network tick.
    const observer=new MutationObserver(events=>{
      for (const e of events) {
        if (e.target===list && e.type==="childList") {
          for (const row of e.addedNodes) if (row._shell) updates.add(row);
          schedule(true);
        } else if (e.target._shell && e.type==="attributes") {
          updates.add(e.target);
          schedule(e.attributeName==="state");
        }
      }
    });
    observer.observe(list,{childList:true,subtree:true,attributes:true,attributeFilter:["state","active","exists","verdict","vs-resumable","hasblockeddata"]});
    list.addEventListener("InitialDownloadsLoaded",()=>{loaded=true;schedule(true);},{once:true});
    window.addEventListener("load",()=>{loaded=true;schedule(true);},{once:true});
    function choose(id){
      filter=id;
      for (const button of filters) button.setAttribute("aria-pressed",String(button.dataset.filter===id));
      schedule(true);
    }
    for (const button of filters) button.addEventListener("click",()=>choose(button.dataset.filter));
    search.addEventListener("input",()=>schedule(true));
    $("vs-files-reset").addEventListener("click",()=>{search.value="";choose("all");search.focus();});
    $("vs-files-folder").addEventListener("click",async()=>{
      error("");
      try {
        const path=await Downloads.getPreferredDownloadsDirectory();
        const folder=new FileUtils.File(path);
        if (!folder.isDirectory()) throw new Error();
        folder.launch();
      } catch {error("Vesper couldn’t open your download folder. Check its location in Settings.");}
    });
    clear.addEventListener("click",()=>{confirm.hidden=false;$("vs-files-keep").focus();});
    const cancel=()=>{confirm.hidden=true;clear.focus();};
    $("vs-files-keep").addEventListener("click",cancel);
    $("vs-files-remove").addEventListener("click",()=>{
      cancel();
      const view=list._placesView;
      if (view?.isCommandEnabled("downloadsCmd_clearDownloads")) view.downloadsCmd_clearDownloads();
    });
    document.addEventListener("keydown",e=>{
      if (e.ctrlKey && e.key.toLowerCase()==="f") { e.preventDefault();search.focus();search.select(); }
      if (e.key==="Escape" && !confirm.hidden) { e.preventDefault();cancel(); }
    });
    for (const key of ["vesper.theme","vesper.reduceMotion"]) Services.prefs.addObserver(key,theme);
    window.addEventListener("unload",()=>{
      for (const key of ["vesper.theme","vesper.reduceMotion"]) Services.prefs.removeObserver(key,theme);
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      updates.clear();
    },{once:true});
  },{once:true});
})();
