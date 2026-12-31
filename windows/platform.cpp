// Called once per Vesper window by Vesper's privileged browser module.
// No auxiliary windows, captures, global hooks or changes to frame styles.
#include "shell.h"
#include <dwmapi.h>

namespace {
bool ourWindow(HWND hwnd) {
    DWORD pid = 0;
    if (!hwnd || !GetWindowThreadProcessId(hwnd, &pid) || pid != GetCurrentProcessId()
        || GetAncestor(hwnd, GA_ROOT) != hwnd) return false;
    wchar_t kind[64]{};
    return GetClassNameW(hwnd,kind,64) && !wcscmp(kind,L"MozillaWindowClass");
}

bool relaunchIdentity(HWND hwnd) {
    using namespace vesper;
    const auto process = executable();
    if (process.empty()) return false;
    const auto base = folder(folder(process));
    const auto launcher = base + L"\\Vesper.exe";
    SetCurrentProcessExplicitAppUserModelID(kAppId);
    if (!regularFile(launcher)) return false;
    // Tell Windows which app to restore after a system-initiated restart.
    // -app is consumed before Gecko records its usual relaunch arguments.
    // Do not register a login item or save any browsing URLs here.
    const auto config = folder(process) + L"\\browser\\application.ini";
    if (regularFile(config)) {
        const auto cmd = L"-app " + quote(config) + L" -os-restarted";
        RegisterApplicationRestart(cmd.c_str(), RESTART_NO_CRASH | RESTART_NO_HANG);
    }
    IPropertyStore* store = nullptr;
    if (FAILED(SHGetPropertyStoreForWindow(hwnd, IID_PPV_ARGS(&store)))) return false;
    // The full relaunch triplet must be present before assigning AppUserModelID.
    // Pinning the GECKO host alone would omit the application.ini selection.
    bool result = setString(store,PKEY_AppUserModel_RelaunchCommand,quote(launcher))
        && setString(store,PKEY_AppUserModel_RelaunchDisplayNameResource,L"@" + launcher + L",-101")
        && setString(store,PKEY_AppUserModel_RelaunchIconResource,launcher + L",0")
        && setString(store,PKEY_AppUserModel_ID,kAppId)
        && SUCCEEDED(store->Commit());
    store->Release();
    return result;
}

void icon(HWND hwnd, WPARAM kind, int metric) {
    const UINT dpi = GetDpiForWindow(hwnd);
    const int size = GetSystemMetricsForDpi(metric, dpi ? dpi : 96);
    HICON img = static_cast<HICON>(LoadImageW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1),
                                IMAGE_ICON, size, size, LR_SHARED | LR_DEFAULTCOLOR));
    if (img) SendMessageW(hwnd, WM_SETICON, kind, reinterpret_cast<LPARAM>(img));
}

bool transparencyAvailable() {
    // Respect Windows accessibility and transparency settings. Wine has no
    // DWM compositor, even if it reports an emulated Windows build number.
    if (GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "wine_get_version")) return false;
    HIGHCONTRASTW hc{sizeof(hc)};
    if (SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(hc), &hc, 0) &&
        (hc.dwFlags & HCF_HIGHCONTRASTON)) return false;
    BOOL active = FALSE;
    if (FAILED(DwmIsCompositionEnabled(&active)) || !active) return false;
    SYSTEM_POWER_STATUS power{};
    if (GetSystemPowerStatus(&power) && power.SystemStatusFlag==1) return false;
    DWORD enabled = 1, bytes = sizeof(enabled);
    const auto rc = RegGetValueW(HKEY_CURRENT_USER,
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        L"EnableTransparency", RRF_RT_REG_DWORD, nullptr, &enabled, &bytes);
    return rc != ERROR_SUCCESS || enabled != 0;
}

// A fallback for Windows 10 and early Windows 11 builds without Gecko's
// system backdrop API. State 3 is the OS blur layer. Gecko still determines
// the transparent region and composites the actual foreground at full alpha.
bool classicBlur(HWND hwnd, bool enabled) {
    struct Accent { DWORD state, flags, color, animation; };
    struct Data { int attribute; Accent* value; SIZE_T bytes; };
    using SetCompositionAttribute = BOOL (WINAPI*)(HWND, Data*);
    auto apply = reinterpret_cast<SetCompositionAttribute>(
        GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetWindowCompositionAttribute"));
    if (!apply) return false;
    Accent accent{ enabled ? 3u : 0u, 0u, 0u, 0u };
    Data data{19, &accent, sizeof(accent)};
    return apply(hwnd, &data) != FALSE;
}
} // namespace

extern "C" __declspec(dllexport) unsigned VesperIdentify(HWND hwnd) {
    if (!ourWindow(hwnd)) return 0;
    // This non-owning marker exists until the last window process exits.
    static const HANDLE inUse=CreateMutexW(nullptr,FALSE,L"Local\\Vesper.Gecko.Desktop.InUse");
    (void)inUse;
    icon(hwnd, ICON_BIG, SM_CXICON);
    icon(hwnd, ICON_SMALL, SM_CXSMICON);
    return relaunchIdentity(hwnd) ? 2 : 1;
}

// Only browser chrome can mark an initialized, ordinary top-level window.
// The property belongs to the HWND and contains no profile or page data.
extern "C" __declspec(dllexport) unsigned VesperActivationTarget(HWND hwnd, unsigned ready) {
    if (!ourWindow(hwnd)) return 0;
    if (ready) return SetPropW(hwnd,vesper::kNormalWindow,reinterpret_cast<HANDLE>(1)) ? 1u : 0u;
    RemovePropW(hwnd,vesper::kNormalWindow);
    return 0;
}

extern "C" __declspec(dllexport) unsigned VesperDefaults(HWND hwnd) {
    if (!ourWindow(hwnd)) return 0;
    return reinterpret_cast<INT_PTR>(ShellExecuteW(hwnd,L"open",
        L"ms-settings:defaultapps?registeredAppUser=Vesper%20Browser",nullptr,nullptr,SW_SHOW)) > 32 ? 1u : 0u;
}
extern "C" __declspec(dllexport) unsigned VesperColors(HWND hwnd) {
    if (!ourWindow(hwnd)) return 0;
    return reinterpret_cast<INT_PTR>(ShellExecuteW(hwnd,L"open",
        L"ms-settings:colors",nullptr,nullptr,SW_SHOW)) > 32 ? 1u : 0u;
}

// The optional about:support WMF inventory starts a utility sandbox. A few
// compatibility environments advertise Windows 10 without its AppContainer
// API. Do not start that diagnostic there. No sandbox setting is changed.
extern "C" __declspec(dllexport) unsigned VesperCanInspectMedia() {
    HMODULE userEnv=LoadLibraryExW(L"userenv.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!userEnv) return 0;
    const bool present=GetProcAddress(userEnv,"DeriveAppContainerSidFromAppContainerName")!=nullptr;
    FreeLibrary(userEnv);
    return present ? 1u : 0u;
}

// 0 solid, 1 Win11 desktop acrylic, 2 legacy OS blur.
extern "C" __declspec(dllexport) unsigned VesperBackdrop(HWND hwnd, unsigned wantsGlass,
                                                         unsigned native, unsigned dark) {
    if (!ourWindow(hwnd)) return 0;
    const BOOL useDark = dark ? TRUE : FALSE;
    const DWORD noBorder = 0xfffffffeu;
    DwmSetWindowAttribute(hwnd, 20, &useDark, sizeof(useDark));
    DwmSetWindowAttribute(hwnd, 34, &noBorder, sizeof(noBorder));
    const bool live = wantsGlass && transparencyAvailable();
    // Windows 11 22H2+. Gecko also applies this preference when DWM restarts.
    if (native) {
        const DWORD backdrop = live ? 3u : 1u; // TRANSIENTWINDOW / NONE
        const auto hr = DwmSetWindowAttribute(hwnd,38,&backdrop,sizeof(backdrop));
        return live && SUCCEEDED(hr) ? 1u : 0u;
    }
    return classicBlur(hwnd,live) && live ? 2u : 0u;
}
