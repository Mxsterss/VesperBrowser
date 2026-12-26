/* Data shared by Home, migration and preferences. Only http(s) links and
 * short display strings can ever be written as shortcuts. */
export const MAX_SHORTCUTS = 18;
const key = "vesper.shortcuts";
const defaults = [
  ["YouTube","https://www.youtube.com/","youtube"],
  ["GitHub","https://github.com/","github"],
  ["Reddit","https://www.reddit.com/","reddit"],
  ["Spotify","https://open.spotify.com/","spotify"],
  ["Wikipedia","https://www.wikipedia.org/","wikipedia"],
];
export function webURI(input, allowBare=false) {
  if (typeof input!=="string" || input.length>8192 || /[\u0000-\u001f\u007f]/.test(input)) return null;
  let url = input.trim();
  if (!url) return null;
  if (allowBare && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    if (/^[^/]*[:]/.test(url) && !/^(?:\[[^\]]+\]|[a-z0-9.-]+):\d+(?:[/?#]|$)/i.test(url)) return null;
    url = "https://"+url;
  }
  try {
    const uri = Services.io.newURI(url);
    return (uri.schemeIs("https") || uri.schemeIs("http")) && uri.host && !uri.userPass ? uri : null;
  } catch { return null; }
}
export function cleanTitle(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0,120);
}
export function link(value, allowBare=false) {
  const uri=webURI(value?.url,allowBare);
  if (!uri) return null;
  return {url:uri.spec, title:cleanTitle(value.title) || uri.displayHost.replace(/^www\./,"")};
}
export function shortcuts() {
  let saved;
  try {saved=JSON.parse(Services.prefs.getStringPref(key,""));} catch {}
  return Array.isArray(saved) ? saved.slice(0,MAX_SHORTCUTS).map(v=>link(v)).filter(Boolean)
    : defaults.map(([title,url])=>({title,url}));
}
export function saveShortcuts(sites) {
  if (!Array.isArray(sites) || sites.length>MAX_SHORTCUTS) return false;
  const data = sites.map(s=>link(s,true));
  if (data.includes(null)) return false;
  if (new Set(data.map(s=>s.url)).size!==data.length) return false;
  Services.prefs.setStringPref(key,JSON.stringify(data));
  return true;
}
export async function iconFor(url) {
  const uri = webURI(url);
  if (!uri) return "";
  const builtIn=defaults.find(([,address])=>Services.io.newURI(address).host===uri.host);
  if (builtIn) return "resource://newtab/vesper/icons/"+builtIn[2]+".svg";
  // A tile never pings a third-party favicon service, or even the site itself.
  try {
    const {PlacesUtils} = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
    const icon = await PlacesUtils.favicons.getFaviconForPage(uri, 48);
    // Imported caches sometimes contain only a 1px placeholder. Use the
    // same local initial as a missing icon, without discarding the bookmark.
    if (icon?.width > 0 && icon.width < 4) return "";
    const data = icon?.dataURI?.spec;
    // Use Gecko's cached image as the src of an <img> in the script-free
    // Home document. Never parse markup or load a remote image URL here.
    if (data?.length <= 196608 && /^data:image\/(?:png|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon|jpeg);base64,/i.test(data)) return data;
  } catch {}
  return "";
}
