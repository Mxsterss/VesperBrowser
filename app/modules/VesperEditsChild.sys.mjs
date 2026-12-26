// Never read a field. A single event per edited document protects it from
// automatic sleeping, even if the user's SessionStore excludes form data.
export class VesperEditsChild extends JSWindowActorChild {
  handleEvent(event) {
    if (this.reported || !event.isTrusted) return;
    this.reported=true;
    this.sendAsyncMessage("Edited");
  }
}
