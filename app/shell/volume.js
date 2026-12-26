(() => {
  const {getLevel,setLevel,playing}=ChromeUtils.importESModule("resource:///modules/vesper/VesperAudioParent.sys.mjs");
  const byId=id=>document.getElementById(id);
  function setup() {
    const button=byId("vesper-volume"),panel=byId("vesper-sound-panel");
    const slider=byId("vesper-sound-range"),output=byId("vesper-sound-value");
    const mute=byId("vesper-sound-mute"),reset=byId("vesper-sound-reset");
    let target=null,keyboard=false;
    function draw() {
      const browser=gBrowser.selectedBrowser;
      if (!browser) return;
      const muted=browser.audioMuted;
      const value=muted?0:getLevel(browser);
      button.toggleAttribute("muted",muted);
      button.toggleAttribute("adjusted",value!==100);
      button.setAttribute("tooltiptext",muted?"Tab muted":"Tab volume · "+value+"%");
      slider.value=String(value);
      slider.setAttribute("aria-valuetext",value+"%");
      output.value=value+"%";
      mute.setAttribute("aria-label",muted?"Unmute tab":"Mute tab");
      mute.title=muted?"Unmute tab":"Mute tab";
      mute.setAttribute("aria-pressed",String(muted));
      reset.disabled=value===100;
    }
    function adjust(value) {
      if (!target || target!==gBrowser.selectedTab || !Number.isInteger(value) || value<0 || value>100) return;
      const browser=target.linkedBrowser;
      if (value) setLevel(browser,value);
      if (Boolean(browser.audioMuted)!==(value===0)) target.toggleMuteAudio();
      draw();
    }
    button.addEventListener("command",event=>{
      if (panel.state!=="closed") {panel.hidePopup();return;}
      keyboard=event.inputSource===MouseEvent.MOZ_SOURCE_KEYBOARD ||
        event.sourceEvent?.type?.startsWith("key");
      target=gBrowser.selectedTab;
      draw();
      button.setAttribute("open","true");
      button.setAttribute("aria-expanded","true");
      panel.openPopup(button,{position:"bottomright topright",y:4});
    });
    panel.addEventListener("popupshown",()=>{
      slider.focus({preventScroll:true,focusVisible:!!keyboard});
    });
    panel.addEventListener("popuphidden",()=>{
      button.removeAttribute("open");
      button.setAttribute("aria-expanded","false");
      target=null;
    });
    slider.addEventListener("input",()=>adjust(slider.valueAsNumber));
    mute.addEventListener("click",()=>{
      if (target && target===gBrowser.selectedTab) {target.toggleMuteAudio();draw();}
    });
    reset.addEventListener("click",()=>adjust(100));
    gBrowser.tabContainer.addEventListener("TabSelect",()=>{
      if (target) panel.hidePopup();
      draw();
    });
    gBrowser.tabContainer.addEventListener("TabAttrModified",event=>{
      if (event.detail.changed.includes("soundplaying") && event.target.hasAttribute("soundplaying")) {
        playing(event.target.linkedBrowser);
      }
      if (event.target===gBrowser.selectedTab && event.detail.changed.includes("muted")) draw();
    });
    draw();
  }
  function delayed(subject) {
    if (subject!==window) return;
    Services.obs.removeObserver(delayed,"browser-delayed-startup-finished");
    setup();
  }
  Services.obs.addObserver(delayed,"browser-delayed-startup-finished");
  window.addEventListener("unload",()=>{
    try {Services.obs.removeObserver(delayed,"browser-delayed-startup-finished");} catch {}
  },{once:true});
})();
