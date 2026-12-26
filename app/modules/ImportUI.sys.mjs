import {profiles,profilesIn} from "resource:///modules/vesper/Profiles.sys.mjs";
import {importData,isAvailable} from "resource:///modules/vesper/Import.sys.mjs";

const parts={
  bookmarks:["Bookmarks","Keep folders together in the bookmarks toolbar."],
  shortcuts:["Home shortcuts","Fill unused spaces on Home. Extra links go into bookmarks."],
  history:["Browsing history","Add the last visit for each address to your history."],
  tabs:["Open tabs","Keep pinned tabs. Each page loads when you select it."],
  extensions:["Extension list","Save names to find compatible add-ons. Review each before installing."],
};
async function pick(win,folder) {
  const picker=Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  const api=Ci.nsIFilePicker;
  picker.init(win.browsingContext,folder?"Choose a browser profile":"Choose a bookmarks file",
    folder?api.modeGetFolder:api.modeOpen);
  if (!folder) picker.appendFilters(api.filterHTML);
  const response=await new Promise(resolve=>picker.open(resolve));
  return response===api.returnOK?picker.file?.path:null;
}
export async function render({window,section,h,group,row,action,button,toggle,select,note,local,topWin}) {
  const owner=topWin();
  const active=()=>section.isConnected && !window.closed;
  if (!isAvailable(owner)) {
    group("Open a regular window","Import is available in regular browsing windows.");
    return;
  }
  const sources=group("Source","Close your other browser first. Passwords, cookies and sign-ins stay in the original profile.");
  const progress=h("span","tag","Looking…");
  const loading=row(sources,"Finding local profiles","",progress);
  const list=await profiles();
  if (!active()) return;
  loading.remove();
  let selected,choice,controls,footer,chosen,trigger,description,locked=false;

  function lock(value) {
    locked=value;
    sources.inert=value;
    controls.inert=value;
    trigger.disabled=value;
    section.setAttribute("aria-busy",String(value));
  }
  function configure(i) {
    if (locked) return;
    selected=list[i];
    if (choice) choice.value=String(i);
    controls?.parentElement.remove();footer?.parentElement.remove();
    if (!selected) return;
    controls=group("What to bring over");
    chosen=new Set();
    function update() {
      if (!trigger) return;
      trigger.disabled=chosen.size===0;
      description.textContent=chosen.size===1?"1 category selected":chosen.size+" categories selected";
    }
    for (const [part,[name,info]] of Object.entries(parts)) {
      if (!selected.parts.includes(part)) continue;
      const disabled=part==="history" && !Services.prefs.getBoolPref("places.history.enabled",true);
      if (!disabled && part!=="history") chosen.add(part);
      const restore=part==="shortcuts" && (selected.vesperHome || selected.legacy) &&
        !Services.prefs.prefHasUserValue("vesper.shortcuts");
      const item=toggle(controls,name,disabled?"Enable history in Privacy to import past visits.":
        restore?"Use your previous Vesper shortcuts in their saved order.":info,
        chosen.has(part),enabled=>{
          if (enabled) chosen.add(part);else chosen.delete(part);
          update();
        },disabled);
      item.dataset.import=part;
    }
    footer=group("");
    trigger=button("Import","vs-primary",run);trigger.id="vs-import-start";
    const line=row(footer,"Import","","");
    description=line.querySelector(".vs-name");
    description.setAttribute("role","status");line.append(trigger);update();
  }
  function populate(index) {
    if (choice) choice.closest(".vs-row").remove();
    if (list.length) {
      choice=select(sources,"Browser profile","",list.map((p,i)=>[String(i),p.browser+" · "+p.label]),String(index),i=>configure(Number(i)));
      sources.prepend(choice.closest(".vs-row"));
    }
    configure(index);
  }
  async function run() {
    if (locked || !chosen.size || !isAvailable(owner)) return;
    lock(true);
    trigger.textContent="Importing…";
    let result;
    try {
      result=await importData(selected,[...chosen],owner,key=>{description.textContent="Reading "+parts[key][0].toLowerCase()+"…";});
    } catch {
      note("Finish the current import before starting another.",true);
    } finally {lock(false);trigger.textContent="Import";}
    if (!active() || !result) return;
    controls.parentElement.remove();footer.parentElement.remove();
    const failed=Object.values(result).some(row=>row.error);
    controls=group(failed?"Some items need attention":"Import complete","Items already in Vesper are skipped.");
    const labels={bookmarks:"On your bookmarks toolbar",shortcuts:"On Home",history:"In History",tabs:"In the tab strip",extensions:"In Settings → Extensions"};
    for (const [key,res] of Object.entries(result)) {
      const info=res.error?"Close the source browser and try again. A protected or unsupported format may require an export.":
        !res.available?"No compatible items found":res.truncated?"Import limit reached":res.overflow?res.overflow+" extra saved as bookmarks":
        res.count?labels[key]:"Already present";
      row(controls,parts[key][0],info,h("span","tag",res.error?"Skipped":String(res.count)));
    }
    if (result.extensions?.available) action(controls,"Review extensions","",()=>local("extensions"));
    footer=group("");
    action(footer,"Import again","",()=>configure(list.indexOf(selected)));
    action(footer,"Back to General","",()=>local("general"));
    controls.scrollIntoView({block:"nearest"});
  }
  if (!list.length) loading.replaceChildren();
  const empty=!list.length?row(sources,"No profiles detected","Choose a profile folder, such as Default inside User Data."):null;
  action(sources,"Choose a profile folder","Use a different Chromium browser or a custom location.",async()=>{
    if (locked) return;
    const path=await pick(window,true);
    if (!path || !active()) return;
    const found=await profilesIn(path);
    if (!found.length) {note("Choose the folder containing Bookmarks, Preferences or History.",true);return;}
    empty?.remove();
    for (const source of found) if (!list.some(s=>s.path===source.path)) list.push(source);
    populate(list.findIndex(s=>s.path===found[0].path));
  });
  action(sources,"Import bookmarks from HTML","Add a file exported by another browser.",async()=>{
    const file=await pick(window,false);
    if (!file || locked || !active()) return;
    if (!/\.html?$/i.test(file) || (await IOUtils.stat(file)).size>64*1024*1024) {
      note("Choose an HTML bookmarks file smaller than 64 MB.",true);return;
    }
    const {BookmarkHTMLUtils}=ChromeUtils.importESModule("resource://gre/modules/BookmarkHTMLUtils.sys.mjs");
    const count=await BookmarkHTMLUtils.importFromFile(file,{replace:false});
    if (active()) note(count===1?"1 bookmark imported":count+" bookmarks imported");
  });
  populate(0);
}
