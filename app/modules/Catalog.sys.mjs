/* The browser provides its own view of the public Mozilla Add-ons catalog.
 * No requests on opening Settings, remote markup, icon tracking or credentials.
 * Gecko performs the download, policy checks, signature check and consent. */
const base="https://addons.mozilla.org/api/v5/addons/";
export const blocker="uBlock0@raymondhill.net";

function display(text,limit) {
  if (typeof text!=="string") return "";
  return text.replace(/[\x00-\x1f\x7F-\x9F\u202A-\u202E\u2066-\u2069]/g, " ")
    .replace(/\s+/g," ").trim().slice(0,limit);
}
function localized(value,locale) {
  return typeof value==="string"?value:value?.["en-US"] || value?.[locale] || "";
}

// Validate the data again at the boundary with the installer. Only public,
// versioned catalog files are candidates. Never download a user-supplied URL.
export function listing(raw) {
  if (raw?.type!=="extension" || raw.status!=="public" || raw.is_disabled || raw.is_noindexed ||
      typeof raw.slug!=="string" || !/^[a-z0-9._-]{1,140}$/i.test(raw.slug) || /^\.+$/.test(raw.slug) ||
      typeof raw.guid!=="string" || !/^[a-z0-9.{}+_@-]{1,255}$/i.test(raw.guid)) return null;
  const ver=raw.current_version, file=ver?.file;
  if (!ver?.compatibility?.firefox || file?.status!=="public" || !Number.isSafeInteger(file.id) || file.id<=0 ||
      typeof file.url!=="string" || !file.url.startsWith("https://addons.mozilla.org/firefox/downloads/file/"+file.id+"/") ||
      !/\/[a-z0-9+._-]+\.xpi$/i.test(file.url) || file.url.split("/").length!==8 ||
      typeof file.hash!=="string" || !/^sha256:[0-9a-f]{64}$/.test(file.hash)) return null;
  const name=display(localized(raw.name,raw.default_locale),90);
  const author=display(raw.authors?.[0]?.name,75);
  const version=display(ver.version,42);
  if (!name || !author || !version) return null;
  const data=Object.freeze({
    name,author,version,id:raw.guid,slug:raw.slug,
    details:"https://addons.mozilla.org/firefox/addon/"+raw.slug+"/",
    file:file.url,hash:file.hash,reviewOnly:!!(raw.has_eula || raw.requires_payment || raw.is_experimental),
    recommended:Array.isArray(raw.promoted) && raw.promoted.some(p=>p?.category==="recommended" && p.apps?.includes("firefox")),
  });
  return data;
}

export async function search(query,{exactBlocker=false,signal}={}) {
  const {setTimeout,clearTimeout}=ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  const keyword=display(query,128);
  if (!keyword && !exactBlocker) return [];
  const path=exactBlocker?"addon/ublock-origin/?lang=en-US":
    "search/?q="+encodeURIComponent(keyword)+"&type=extension&app=firefox&page_size=6&lang=en-US";
  const request = new AbortController();
  const cancel=()=>request.abort();
  if (signal?.aborted) return [];
  signal?.addEventListener("abort",cancel,{once:true});
  const timer = setTimeout(cancel,18000);
  try {
    const res=await fetch(base+path,{credentials:"omit",referrerPolicy:"no-referrer",
      cache:"no-store",redirect:"error",signal:request.signal,headers:{Accept:"application/json"}});
    if (!res.ok) throw new Error("Extension catalog unavailable");
    const reader=res.body.getReader(), decoder=new TextDecoder();
    let bytes=0, json="";
    while (true) {
      const {value,done}=await reader.read();
      if (done) break;
      if ((bytes+=value.length)>2*1024*1024) {
        cancel();
        throw new Error("Catalog data too large");
      }
      json+=decoder.decode(value,{stream:true});
    }
    const result=JSON.parse(json+decoder.decode());
    const entries=exactBlocker?[result]:result?.results;
    if (!Array.isArray(entries)) throw new Error("Invalid catalog response");
    return entries.slice(0,6).filter(raw=>!!listing(raw) &&
      (!exactBlocker || (raw.guid===blocker && raw.slug==="ublock-origin" &&
        raw.authors[0]?.id===11423598)));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort",cancel);
  }
}

// Match the native about:addons recommendations flow. An install requires a
// separate explicit click once the result and author have been displayed.
export async function requestInstall(win,raw) {
  const item=listing(raw);
  if (!item || item.reviewOnly) throw new Error("Not an installable result");
  const browser=win.docShell.chromeEventHandler;
  const top=win.browsingContext.topChromeWindow;
  const ready=()=>!win.closed && top.gBrowser.selectedBrowser===browser &&
    browser.contentDocument===win.document && browser.currentURI.specIgnoringRef==="about:preferences" &&
    win.location.hash==="#vesper-extensions" && browser.contentPrincipal.isSystemPrincipal;
  if (!ready()) return false;
  const {AddonManager}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const install=await AddonManager.getInstallForURL(item.file,{
    id:item.id,name:item.name,type:"extension",hash:item.hash,version:item.version,
    telemetryInfo:{source:"about:addons"}
  });
  if (!ready()) {install.cancel();return false;}
  AddonManager.installAddonFromWebpage("application/x-xpinstall",browser,
    Services.scriptSecurityManager.getSystemPrincipal(),install);
  return true;
}
