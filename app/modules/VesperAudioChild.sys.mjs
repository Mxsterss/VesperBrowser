/* Scale each player relative to its own volume. Never replace a player,
 * capture audio, add a script to a page or change a player's muted flag. */
const playerEvents=["volumechange","play","loadstart"];
export class VesperAudioChild extends JSWindowActorChild {
  level=100;
  generation=0;
  saved=new WeakMap();
  tracked=new Set();
  roots=new WeakSet();
  listeners=new Set();
  queued=false;
  async handleEvent({type,target}) {
    if (type==="pagehide") {
      this.generation++;
      this.stop(true);
      this.level=100;
    } else if (type==="volumechange" || type==="play" || type==="loadstart") {
      if (this.level!==100 && this.media(target)) this.apply(target);
    } else if (type==="DOMDocElementInserted" || type==="pageshow") {
      const now=++this.generation;
      try {
        const value=await this.sendQuery("Read");
        if (now===this.generation) this.set(value);
      } catch { /* The browsing context closed. */ }
    }
  }
  receiveMessage({name,data}) {
    if (name==="Playing" && this.observer) {
      this.observeComponents();
      return;
    }
    if (name!=="Level") return;
    this.generation++;
    this.set(data);
  }
  media(element) {
    return element instanceof this.contentWindow.HTMLMediaElement;
  }
  apply(element) {
    if (this.level===100) return;
    let state=this.saved.get(element);
    if (!state) {
      this.tracked.add(new WeakRef(element));
      state={original:element.volume,applied:element.volume};
      this.saved.set(element,state);
    } else if (Math.abs(element.volume-state.applied)>1e-6) {
      // The site's own slider moved while the Vesper control was active.
      state.original=element.volume;
    }
    const value=state.original*this.level/100;
    if (Math.abs(element.volume-value)>1e-6) element.volume=value;
    state.applied=element.volume;
  }
  scan(node) {
    if (this.media(node)) this.apply(node);
    else if (node.querySelectorAll) for (const el of node.querySelectorAll("audio,video")) this.apply(el);
  }
  // Some sites render their player in an open or closed web component.
  // Media events do not cross that boundary. Subscribe only while adjusted,
  // and leave all UA-provided controls and non-media content untouched.
  observeComponents() {
    if (!this.observer || !this.contentWindow) return;
    for (const root of this.contentWindow.document.getConnectedShadowRoots()) {
      if (root.isUAWidget() || this.roots.has(root)) continue;
      this.roots.add(root);
      this.listeners.add(new WeakRef(root));
      for (const type of playerEvents) root.addEventListener(type,this,true);
      this.observer.observe(root,{subtree:true,childList:true});
      this.scan(root);
    }
    if (this.listeners.size>128) for (const ref of this.listeners) {
      if (!ref.deref()) this.listeners.delete(ref);
    }
  }
  set(percent) {
    if (!Number.isInteger(percent) || percent<1 || percent>100 || !this.contentWindow) return;
    if (this.level===percent) return;
    this.level=percent;
    if (percent===100) {this.stop(true);return;}
    if (!this.observer) {
      const win=this.contentWindow;
      for (const type of playerEvents) win.addEventListener(type,this,true);
      this.observer=new win.MutationObserver(changes=>{
        let changed=false;
        for (const record of changes) for (const node of record.addedNodes) {
          if (node.nodeType===1) {this.scan(node);changed=true;}
        }
        if (changed && !this.queued) {
          this.queued=true;
          win.requestAnimationFrame(()=>{
            this.queued=false;
            this.observeComponents();
          });
        }
      });
      this.observer.observe(win.document,{subtree:true,childList:true});
      this.scan(win.document);
      this.observeComponents();
    } else {
      this.observeComponents();
      for (const ref of this.tracked) {
        const element=ref.deref();
        if (element) this.apply(element);
        else this.tracked.delete(ref);
      }
    }
  }
  stop(restore) {
    this.observer?.disconnect();
    this.observer=null;
    for (const type of playerEvents) {
      this.contentWindow?.removeEventListener(type,this,true);
      for (const ref of this.listeners) ref.deref()?.removeEventListener(type,this,true);
    }
    this.roots=new WeakSet();
    this.listeners.clear();
    this.queued=false;
    if (restore) for (const ref of this.tracked) {
      const item=ref.deref();
      if (!item) continue;
      const state=this.saved.get(item);
      if (state && Math.abs(state.applied-item.volume)<1e-6) item.volume=state.original;
    }
    this.tracked.clear();
    this.saved=new WeakMap();
  }
  didDestroy() {this.generation++;this.stop(false);}
}
