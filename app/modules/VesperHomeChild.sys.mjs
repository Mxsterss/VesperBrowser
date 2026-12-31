// Runs in privilegedabout, never in the browser chrome process. Home has
// no inline scripts and no web-facing RPC interface. Only trusted UI actions
// can save a tile or open a link.
import {createScopes} from "resource:///modules/vesper/Scopes.sys.mjs";
export class VesperHomeChild extends JSWindowActorChild {
  mode="search";
  async handleEvent({type}) {
    if (type==="pagehide") {
      this.pause();
      return;
    }
    if (!this.doc) {
      this.doc=this.contentWindow.document;
      if (!this.doc.getElementById("search")) return;
      this.attach();
    }
    if (type==="pageshow" || !this.started) {
      this.started=true;
      await this.refresh();
    }
  }
  didDestroy() { this.pause(); this.doc=null; }
  async receiveMessage({name,data}) {
    if (name==="Refresh" && this.doc && !this.doc.hidden) this.refresh();
    if (name!=="WhatChanged" || this.doc?.body?.dataset.ready!=="home" ||
        this.doc.visibilityState!=="visible") return false;
    const panel=this.$("changes");
    if(!panel || this.$("editor").open)return false;
    if (!panel.open) {
      this.$("changes-title").textContent=data.heading;
      this.$("changes-version").textContent="Vesper "+data.version;
      this.$("change-list").replaceChildren(...data.changes.map(note=>this.make("li",note)));
      for (const button of panel.querySelectorAll("button")) {
        button.addEventListener("click",()=>panel.close(),{once:true});
      }
      panel.showModal();
      this.$("changes-done").focus({preventScroll:true});
    }
    return true;
  }
  $(id) { return this.doc.getElementById(id); }
  make(tag, label) {
    const el=this.doc.createElement(tag);
    if (label!=null) el.textContent=label;
    return el;
  }
  icon(item) {
    if (item.icon) {
      const img=this.make("img");
      img.alt="";
      img.draggable=false;
      const fallback=()=>{
        if (this.doc && img.isConnected) img.replaceWith(this.icon({...item,icon:""}));
      };
      img.addEventListener("error",fallback,{once:true});
      img.addEventListener("load",()=>{
        if (img.naturalWidth<4 || img.naturalHeight<4) fallback();
      },{once:true});
      img.src=item.icon;
      return img;
    }
    const label=this.make("span",Array.from(item.title||"?")[0].toUpperCase());
    label.className="initial";
    return label;
  }
  async request(name,data) {
    try { return await this.sendQuery(name,data); }
    catch { return null; }
  }
  stopClock() {
    if (this.timer && this.doc) this.doc.defaultView?.clearTimeout(this.timer);
    this.timer=0;
  }
  pause() {
    this.stopClock();
    this.seq=(this.seq||0)+1;
    if (this.doc && this.list) this.closeResults();
  }
  tick() {
    this.stopClock();
    if (!this.doc || this.doc.hidden || this.$("clock").hidden) return;
    const d=new Date();
    const clock=this.$("clock");
    clock.firstElementChild.textContent=d.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    clock.lastElementChild.textContent=d.toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric"});
    this.timer=this.doc.defaultView.setTimeout(()=>this.tick(),60100-(+d % 60000));
  }
  async refresh() {
    const seq=this.seq=(this.seq||0)+1;
    const state=await this.request("State");
    if (!state || !this.doc || this.seq!==seq) return;
    const root=this.doc.documentElement;
    root.dataset.theme=state.theme;
    root.toggleAttribute("data-reduce",state.reduce);
    this.$("clock").hidden=!state.clock;
    this.$("sites").hidden=!state.shortcuts;
    this.tick();
    this.engine=state.engine;
    this.placeholder();
    const previous=this.state?.items;
    this.state=state;
    const signature=JSON.stringify(state.items);
    if (signature!==this.signature) {
      this.signature=signature;
      this.renderShortcuts(state.items,previous);
    }
    this.doc.body.dataset.ready="home";
  }
  renderShortcuts(items,previous) {
    const sites=this.$("sites");
    // Animate the changed positions, not another introduction for every
    // bookmark. Wait for storage to accept the order before displaying it.
    const move=previous && !sites.hidden && !this.doc.hidden && !this.state.reduce &&
      !this.doc.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const before=new Map();
    const focus=this.doc.activeElement;
    let refocus=null;
    if (previous) {
      for (const [i,el] of [...sites.children].entries()) {
        const key=previous[i]?.url??"";
        if (el===focus) refocus=key;
        if (move) before.set(key,[el.offsetLeft,el.offsetTop]);
      }
    }
    sites.toggleAttribute("data-drawn",!!previous);
    sites.replaceChildren();
    for (const [index,item] of items.entries()) {
      const el=this.make("button");
      el.title=item.title;
      el.setAttribute("aria-label",item.title);
      el.dataset.index=index;
      el.append(this.icon(item));
      el.draggable=true;
      const go=event=>{
        if (!event.isTrusted || event.button===2) return;
        this.open(item.url,true,event);
      };
      el.addEventListener("click",go);
      el.addEventListener("auxclick",go);
      el.addEventListener("contextmenu",event=>{
        event.preventDefault();
        if (event.isTrusted) this.edit(index);
      });
      el.addEventListener("keydown",event=>{
        if (!event.isTrusted) return;
        if (event.key==="F2") this.edit(index);
        if (event.altKey && ["ArrowRight","ArrowLeft"].includes(event.key)) {
          event.preventDefault();
          const dest=index+(event.key==="ArrowLeft"?-1:1);
          if (dest>=0 && dest<items.length) this.move(index,dest);
        }
      });
      el.addEventListener("dragstart",e=>{
        if (!e.isTrusted) return;
        this.drag=index; e.dataTransfer.effectAllowed="move";
        e.dataTransfer.setData("text/plain",item.title);
      });
      el.addEventListener("dragover",e=>{
        if (this.drag==null) return;
        e.preventDefault(); e.dataTransfer.dropEffect="move";el.setAttribute("data-over","");
      });
      el.addEventListener("dragleave",()=>el.removeAttribute("data-over"));
      el.addEventListener("dragend",()=>{
        this.drag=null;
        for(const target of sites.querySelectorAll("[data-over]"))target.removeAttribute("data-over");
      });
      el.addEventListener("drop",e=>{
        e.preventDefault();el.removeAttribute("data-over");
        if (e.isTrusted && this.drag!=null) this.move(this.drag,index);
        this.drag=null;
      });
      sites.append(el);
    }
    if (items.length < this.state.capacity) {
      const add=this.make("button");
      add.id="add"; add.title="Add shortcut";
      add.setAttribute("aria-label",add.title);
      const svg=this.doc.createElementNS("http://www.w3.org/2000/svg","svg");
      const d=this.doc.createElementNS(svg.namespaceURI,"path");
      svg.setAttribute("viewBox","0 0 24 24");
      svg.setAttribute("width","20");
      svg.setAttribute("height","20");
      d.setAttribute("d","M12 5v14M5 12h14");
      svg.append(d); add.append(svg);
      add.addEventListener("click",e=>{if(e.isTrusted)this.edit(-1);});
      sites.append(add);
    }
    if (!previous) return;
    for (const [i,el] of [...sites.children].entries()) {
      const key=items[i]?.url??"";
      if (refocus===key) el.focus({preventScroll:true});
      if (!move) continue;
      const old=before.get(key);
      const x=old?old[0]-el.offsetLeft:0, y=old?old[1]-el.offsetTop:0;
      if (old && !x && !y) continue;
      const start=old ? {translate:x+"px "+y+"px"} : {opacity:0,scale:.82};
      el.animate([start,{opacity:1,translate:"0px 0px",scale:1}],
        {duration:310,easing:"cubic-bezier(.16,.88,.25,1)"});
    }
  }
  async move(from,to) {
    if (from===to || this.moving) return;
    this.moving=true;
    const items=this.state.items.map(({title,url})=>({title,url}));
    items.splice(to,0,items.splice(from,1)[0]);
    try {
      if (await this.request("Save",items)==="" && this.doc) {
        await this.refresh();
        if (this.doc && !this.doc.hidden) this.$("sites").children[to]?.focus({preventScroll:true});
      }
    } finally { this.moving=false; }
  }
  edit(index) {
    this.editing=index;
    this.$("editor-heading").textContent=index<0?"Add shortcut":"Edit shortcut";
    this.$("remove").hidden=index<0;
    this.$("error").hidden=true;
    this.$("label").value=this.state.items[index]?.title||"";
    this.$("address").value=this.state.items[index]?.url||"";
    this.$("editor").showModal();
    this.$("label").focus();
  }
  async save(remove) {
    const items=this.state.items.map(({title,url})=>({title,url}));
    if (remove) {
      if (this.editing<0) return;
      items.splice(this.editing,1);
    } else {
      const item={url:this.$("address").value.trim(), title:this.$("label").value.trim()};
      if (this.editing<0) items.push(item);
      else items[this.editing]=item;
    }
    const result=await this.request("Save",items);
    if (!this.doc) return;
    if (result==="") this.$("editor").close();
    else {
      this.$("error").textContent=result||"Couldn’t save this shortcut. Please try again.";
      this.$("error").hidden=false;
      this.$("address").focus();
    }
  }
  async open(value,direct,event,forceSearch=false) {
    if (!event.isTrusted || !value.trim()) return;
    if (this.mode!=="search" && !direct) return;
    const newTab=event.ctrlKey || event.metaKey || event.button===1;
    this.closeResults();
    if (this.mode==="tabs" && !newTab) {
      if (!await this.request("SelectTab",value) && this.doc) this.updateMatches();
      return;
    }
    const result=await this.request("Go",{value,direct,newTab,forceSearch});
    if (result===false && this.doc) {
      this.$("notice").textContent="Enter a web address or a search.";
      this.$("notice").hidden=false;
    }
  }
  closeResults() {
    this.version++;
    this.list.hidden=true;
    this.list.replaceChildren();
    this.list.removeAttribute("aria-busy");
    this.$("notice").hidden=true;
    this.input.setAttribute("aria-expanded","false");
    this.input.removeAttribute("aria-activedescendant");
    this.index=-1;
    this.matches=[];
    if (this.debounce) this.doc.defaultView?.clearTimeout(this.debounce);
    this.debounce=0;
  }
  select(i) {
    this.index=i;
    for (const [j,el] of [...this.list.children].entries()) el.setAttribute("aria-selected",String(i===j));
    if (i<0) this.input.removeAttribute("aria-activedescendant");
    else {
      const option=this.list.children[i];
      this.input.setAttribute("aria-activedescendant",option.id);
      option.scrollIntoView({block:"nearest"});
    }
  }
  placeholder() {
    this.input.placeholder=({search:"Search "+(this.engine||"DuckDuckGo")+" or enter address",
      history:"Search browsing history",tabs:"Search open tabs",bookmarks:"Search bookmarks"})[this.mode];
  }
  chooseMode(mode) {
    this.mode=mode;
    this.tools.mark(mode);
    this.placeholder();
    this.input.focus();
    this.updateMatches();
  }
  updateMatches() {
    const value=this.input.value.trim();
    const scoped=this.mode!=="search";
    this.$("notice").hidden=true;
    this.$("field").toggleAttribute("data-text",!!value);
    if (!value && !scoped) return this.closeResults();
    if (this.debounce) this.doc.defaultView.clearTimeout(this.debounce);
    const version=++this.version;
    const keepRows=!this.list.hidden && this.renderedMode===this.mode &&
      this.list.children.length>(scoped?0:1);
    const render=items=>{
      if (!this.doc || this.doc.hidden || this.version!==version || this.doc.activeElement!==this.input) return;
      this.renderedMode=this.mode;
      this.list.removeAttribute("aria-busy");
      this.list.hidden=scoped && !items.length;
      this.input.setAttribute("aria-expanded",String(!this.list.hidden));
      this.list.replaceChildren();
      this.matches=scoped?items:[{title:value,url:"",icon:"resource://newtab/vesper/vesper.svg"},...items];
      for (const [i,item] of this.matches.entries()) {
        const row=this.make("button");
        row.tabIndex=-1;
        row.id="option-"+i;
        row.setAttribute("role","option");
        let detail=item.url;
        if (i===0 && !scoped) detail=/^(?:https?:\/\/|localhost\b|\S+\.\S+)/i.test(value)?"Visit address":"Search "+(this.engine||"DuckDuckGo");
        if (this.mode==="tabs") detail="Switch to tab";
        row.append(this.icon(item),this.make("strong",item.title),this.make("small",detail));
        row.addEventListener("mousedown",e=>e.preventDefault());
        row.addEventListener("click",e=>{
          if (this.version===version) this.open(item.url||value,!!item.url,e);
        });
        this.list.append(row);
      }
      this.select(this.matches.length?0:-1);
    };
    // Keep the panel height stable between keystrokes while a local Places
    // query is outstanding. Neither a click nor Enter can select stale data.
    if (keepRows) {
      this.list.setAttribute("aria-busy","true");
      this.matches=[];
      this.select(-1);
      if (!scoped) this.list.firstElementChild.querySelector("strong").textContent=value;
    } else render([]);
    this.debounce=this.doc.defaultView.setTimeout(async()=>{
      this.debounce=0;
      const list=await this.request("Suggest",{query:value,mode:this.mode});
      if (!this.doc || this.doc.hidden || version!==this.version || this.doc.activeElement!==this.input) return;
      if (this.index<=0) render(list||[]);
      if (scoped && !list?.length) {
        this.$("notice").textContent=value?"No matching "+(this.mode==="history"?"history entries":this.mode)+".":
          (this.mode==="tabs"?"No other sites open in this window.":this.mode==="history"?"No browsing history yet.":"No bookmarks yet.");
        this.$("notice").hidden=false;
      }
    },72);
  }
  attach() {
    this.input=this.$("search"); this.list=this.$("results");
    this.doc.addEventListener("visibilitychange",()=>{
      if (!this.doc) return;
      if (this.doc.hidden) this.pause();
      else {
        this.refresh();
        if (this.doc.activeElement===this.input) this.updateMatches();
      }
    });
    this.tools=createScopes(this.doc,key=>this.chooseMode(key));
    this.list.before(this.tools.scope);
    this.version=0; this.index=-1; this.matches=[];
    for (const id of ["close","cancel"]) this.$(id).addEventListener("click",e=>{if (e.isTrusted) this.$("editor").close();});
    for (const id of ["save","remove"]) this.$(id).addEventListener("click",e=>{if (e.isTrusted) this.save(id==="remove");});
    this.$("editor").addEventListener("keydown",e=>{
      if (e.isTrusted && !e.isComposing && e.key==="Enter" && e.target.localName==="input") {
        e.preventDefault();this.save(false);
      }
    });
    this.input.addEventListener("input",()=>this.updateMatches());
    this.input.addEventListener("focus",()=>this.updateMatches());
    this.input.addEventListener("blur",()=>{
      this.closeResults();
      this.mode="search";
      this.tools.mark(this.mode);
      this.placeholder();
    });
    this.$("submit").addEventListener("mousedown",e=>e.preventDefault());
    this.$("submit").addEventListener("click",e=>{
      if (!e.isTrusted) return;
      if (this.mode!=="search") {
        const match=this.matches[this.index];
        if (match) this.open(match.url,true,e);
      } else if (this.input.value.trim()) this.open(this.input.value,false,e);
      else this.input.focus();
    });
    this.input.addEventListener("keydown",e=>{
      if (e.isComposing || !e.isTrusted) return;
      if (e.key==="Escape") {
        e.preventDefault();
        if (this.mode!=="search") this.chooseMode("search");
        else if (!this.list.hidden) this.closeResults();
        else this.input.blur();
      } else if (e.key==="Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const keys=["search","tabs","bookmarks","history"];
        const key=keys[keys.indexOf(this.mode)+(e.shiftKey?-1:1)];
        if (key) {e.preventDefault();this.chooseMode(key);}
      } else if (e.key==="Backspace" && !this.input.value && this.mode!=="search") {
        this.chooseMode("search");
      } else if (e.key==="Enter") {
        e.preventDefault();
        const match=this.matches[this.index];
        this.open(match?.url||this.input.value,!!match?.url,e);
      } else if (this.matches.length && ["ArrowUp","ArrowDown"].includes(e.key)) {
        e.preventDefault();
        this.select((this.index+(e.key==="ArrowDown"?1:-1)+this.matches.length)%this.matches.length);
      }
    });
  }
}
