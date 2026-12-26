import * as updates from "resource:///modules/vesper/Maintenance.sys.mjs";

const mb=bytes=>(bytes>=1048576?(bytes/1048576).toFixed(1)+" MB":Math.max(1,Math.round(bytes/1024))+" KB");
const ring="M12 3a9 9 0 1 1-7.8 4.5M4 3v5h5";
const arrow="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3";
const check="m5 12 4.5 4.5L19 7";

export function render({window,document,topWin,section,h,button,icon,group,row,action}){
  const card=h("section","vs-update");
  card.id="vesper-updates";
  const art=h("div","vu-art");
  art.setAttribute("aria-hidden","true");
  const scene=h("div","vu-scene"),mark=h("div","vu-mark");
  const progress=icon("M12 1a11 11 0 1 1 0 22 11 11 0 1 1 0-22");
  progress.classList.add("vu-ring");
  progress.firstElementChild.setAttribute("pathLength","100");
  const done=icon(check);done.classList.add("vu-done");
  scene.append(mark,done);
  art.append(scene,progress);
  const info=h("div","vu-info");
  const status=h("div","vu-status");
  status.setAttribute("role","status");
  status.setAttribute("aria-live","polite");
  const title=h("h2"),body=h("p");
  status.append(title,body);
  const buttons=h("div","vu-buttons");
  const slider=h("progress","vu-progress");slider.max=1;
  slider.setAttribute("aria-label","Download progress");
  const amount=h("div","vu-amount");
  const transfer=h("div","vu-transfer");
  transfer.append(slider,amount);
  const retry=h("p","vu-retry","Connection interrupted. Retrying…");
  retry.setAttribute("role","status");
  retry.hidden=true;
  const controls=h("div","vu-controls");
  controls.append(transfer,buttons);
  info.append(status,retry,controls);
  card.append(info,art);section.append(card);
  const notes=h("section","vu-notes vs-group");
  const caption=h("h2"),sheet=h("div","vs-box");
  const heading=h("h3"),changes=h("ul");
  sheet.append(heading,changes);notes.append(caption,sheet);
  section.append(notes);
  const version=group("On this device");
  row(version,"Vesper @@VERSION@@","Windows x64  ·  Gecko "+Services.appinfo.version,h("span","tag","Installed"));
  const source=action(version,"Release source","GitHub  ·  VesperBrowser / main",()=>{
    topWin().openWebLinkIn(updates.repositoryURL+(revision?"/commit/"+revision:""),"tab");
  },true);
  const notice=h("p","vu-notice","Vesper checks only when you ask. Updates replace changed program files. Your profile, extensions and downloads stay in place.");
  section.append(notice);
  let last="",revision="";
  const run=(label,path,fn)=>{
    const el=button("","vs-primary",fn);
    el.append(icon(path),h("span","",label));buttons.append(el);
    return el;
  };
  const secondary=(label,fn)=>buttons.append(button(label,"vu-secondary",fn));
  return updates.watch(s=>{
    const phase=s.phase;
    retry.hidden=!s.retrying;
    if (phase==="downloading"){
      slider.value=s.received/s.total;
      amount.textContent=(s.received?mb(s.received):"0 KB")+" of "+mb(s.total);
      progress.firstElementChild.style.strokeDasharray=(slider.value*100)+" 100";
    }
    if (last===phase)return;
    last=phase;
    revision=s.commit||"";
    source.querySelector(".vs-detail").textContent=revision?"GitHub  ·  main  ·  "+revision.slice(0,8):"GitHub  ·  VesperBrowser / main";
    card.dataset.phase=phase;
    const hadFocus=buttons.contains(document.activeElement);
    buttons.replaceChildren();
    status.getAnimations().forEach(a=>a.cancel());
    if(!Services.prefs.getBoolPref("vesper.reduceMotion",false) && !window.matchMedia("(prefers-reduced-motion:reduce)").matches){
      status.animate([{transform:"translateY(4px)",opacity:.35},{transform:"none",opacity:1}],
        {duration:230,easing:"cubic-bezier(.15,.83,.21,1)"});
    }
    if(phase!=="downloading")progress.firstElementChild.style.removeProperty("stroke-dasharray");
    transfer.hidden=phase!=="downloading";
    notes.hidden=!s.changes;
    if(!notes.hidden && caption.dataset.commit!==s.commit){
      caption.dataset.commit=s.commit;
      caption.textContent="What’s new in "+s.target;
      heading.textContent=s.heading;
      changes.replaceChildren(...s.changes.map(text=>h("li","",text)));
    }
    const say=(a,b)=>{title.textContent=a;body.textContent=b;};
    const checkNow=()=>updates.check(topWin());
    const exit=()=>updates.cancel();
    switch(phase){
      case "idle":
        say("Vesper @@VERSION@@","Check GitHub for a new Windows release.");
        run("Check for updates",ring,checkNow).id="vesper-version-check";break;
      case "checking":
        say("Checking for updates…","Reading the latest push and checking its signature.");
        secondary("Cancel",exit);break;
      case "comparing":
        say("Checking your files…","Finding what changed in Vesper "+s.target+".");
        secondary("Cancel",exit);break;
      case "current":
        say("You’re up to date",s.older?"Your installed build is newer than the latest published update.":"Vesper @@VERSION@@ is the latest signed Windows release.");
        run("Check again",ring,checkNow);break;
      case "available":
        say("Vesper "+s.target+" is available",s.count+" changed "+(s.count===1?"file":"files")+"  ·  "+mb(s.total));
        run("Download update",arrow,()=>updates.download(topWin()));
        secondary("Later",()=>updates.discard());break;
      case "downloading":
        say("Downloading Vesper "+s.target,"You can keep browsing while the update downloads.");
        secondary("Cancel",exit);break;
      case "verifying":
        say("Verifying the update…","Checking the downloaded files before restart.");break;
      case "deferred":
      case "ready":
        say("Ready to restart",s.message||"Save your work. Your regular tabs will reopen after the update.");
        run("Restart and update",ring,()=>updates.restart(topWin()));
        secondary("Discard update",()=>updates.discard());break;
      case "closing":
        say("Preparing to restart…","Vesper will reopen after your files have been verified.");break;
      default:
        say("Update paused",s.message||"Please try again.");
        run("Try again",ring,checkNow);break;
    }
    if(hadFocus)buttons.firstElementChild?.focus({preventScroll:true});
  });
}
