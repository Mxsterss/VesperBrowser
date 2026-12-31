// Window objects and tabs never leave browser chrome. Limit the view to
// user's open tabs of the same privacy type, even across multiple windows.
function fold(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase();
}

function cachedIcon(image) {
  // Vector favicons on Windows can be wrapped by Gecko's image decoder.
  // Keep the wrapper, including its isolated decode path. Do not follow
  // a web URL from inside a moz-remote-image address.
  if (/^moz-remote-image:\/\/\?url=data%3Aimage%2F(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon|svg%2Bxml)%(?:3B|2C)[^&]*(?:&(?:colorScheme|contentParentId|width|height|stretch)=[\w.-]+)*$/i.test(image)) return image;
  return /^(?:data:image\/(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]|chrome:\/\/(?:browser|global|branding)\/|resource:\/\/newtab\/vesper\/)/i.test(image) ? image : "";
}

export function searchTabs(tabs, text, kind) {
  const q = fold(text).trim();
  const tokens = q.split(/\s+/).filter(Boolean);
  return tabs.filter(item => {
    if (kind !== "all" && !item[kind]) return false;
    const haystack = fold(item.title+" "+item.site+" "+(item.group || ""));
    return tokens.every(token => haystack.includes(token));
  }).map(item => {
    const site = fold(item.site), title = fold(item.title);
    const rank = q ? site===q || title===q ? 0 :
      site.startsWith(q) || title.startsWith(q) ? 1 : 2 : 0;
    return {item,rank};
  }).sort((a,b) => a.rank-b.rank || Number(a.item.current)-Number(b.item.current)
      || b.item.last-a.item.last).map(x=>x.item);
}

export function collectTabs(owner, windows, isPrivate, displaySite=uri=>uri.displayHostPort) {
  const privateWindow = isPrivate(owner);
  const items = [];
  let number = 0;
  for (const win of windows) {
    if (win.closed || win.isClosing || !win.gBrowser || !win.toolbar.visible ||
        isPrivate(win)!==privateWindow) continue;
    ++number;
    for (const tab of win.gBrowser.tabs) {
      if (tab.closing || tab.hidden || !tab.linkedBrowser) continue;
      const uri = tab.linkedBrowser.currentURI;
      let site = "";
      try {
        if (uri.schemeIs("https") || uri.schemeIs("http")) {
          site = displaySite(uri) || uri.displayHostPort;
        } else if (uri.schemeIs("file")) site = "Local file";
        else if (uri.schemeIs("about")) site = "Vesper";
      } catch {}
      const image = tab.getAttribute("image") || "";
      items.push({
        tab,win,number,site,title:tab.label || site || "New Tab",
        group:tab.group?.label || "",
        last:Number(tab.lastAccessed)||0,
        current:win===owner && win.gBrowser.selectedTab===tab,
        pinned:!!tab.pinned, audio:!!(tab.soundPlaying || tab.muted),
        sleeping:tab.hasAttribute("pending"),
        // Reuse a cached icon only. Never fetch web resources on a query.
        icon:cachedIcon(image),
      });
    }
  }
  return items;
}
