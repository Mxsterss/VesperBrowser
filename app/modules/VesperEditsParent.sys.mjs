const edited=new WeakSet();

export function hasEdits(global) {
  return edited.has(global);
}

export class VesperEditsParent extends JSWindowActorParent {
  receiveMessage({name}) {
    if (name!=="Edited") return;
    const frame=this.browsingContext;
    if (frame?.currentWindowGlobal!==this.manager) return;
    const top=frame.top.currentWindowGlobal;
    if (top) edited.add(top);
  }
}
