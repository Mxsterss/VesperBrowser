/* Vesper's application-only API to its native Windows module.
 * No document, URL, filename from the Web or untrusted message reaches it. */
let api;
function load() {
  if (api !== undefined) return api;
  api = null;
  try {
    const {ctypes} = ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs");
    const file = Services.dirsvc.get("GreD", Ci.nsIFile);
    file.append("VesperPlatform.dll");
    const library = ctypes.open(file.path);
    const ui = ctypes.unsigned_int;
    const hwnd = ctypes.voidptr_t;
    api = {
      library,
      identify: library.declare("VesperIdentify", ctypes.default_abi, ui, hwnd),
      defaults: library.declare("VesperDefaults", ctypes.default_abi, ui, hwnd),
      colors: library.declare("VesperColors", ctypes.default_abi, ui, hwnd),
      mediaInventory: library.declare("VesperCanInspectMedia", ctypes.default_abi, ui),
      backdrop: library.declare("VesperBackdrop", ctypes.default_abi, ui, hwnd, ui, ui, ui),
      handle(win) {
        const raw = win.docShell.treeOwner.QueryInterface(Ci.nsIBaseWindow).nativeHandle;
        return ctypes.voidptr_t(ctypes.UInt64(raw));
      }
    };
  } catch (error) {
    console.error("Vesper could not initialize Windows shell integration", error);
  }
  return api;
}
export function identify(win) {
  const dll = load();
  if (!dll) return 0;
  try { return dll.identify(dll.handle(win)); }
  catch (error) { console.error("Vesper window identity",error); return 0; }
}
export function canInspectMedia() {
  try { return !!load()?.mediaInventory(); }
  catch { return false; }
}
export function defaults(win) {
  const dll = load();
  return !!dll && dll.defaults(dll.handle(win)) === 1;
}
export function colors(win) {
  const dll = load();
  return !!dll && dll.colors(dll.handle(win)) === 1;
}
export function backdrop(win, glass, system, dark) {
  const dll = load();
  if (!dll) return system && glass ? 1 : 0;
  try { return dll.backdrop(dll.handle(win), +glass, +system, +dark); }
  catch (error) { console.error("Vesper window material",error); return system && glass ? 1 : 0; }
}
