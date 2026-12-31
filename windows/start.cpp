// Vesper's application entry point. Gecko owns all windows and input.
#include "shell.h"
#include <shlwapi.h>
namespace vesper::update {
int dispatch(int count,wchar_t** argv,const std::wstring& self);
}

namespace {
using namespace vesper;
struct Target {
    const std::wstring& host;
    HWND active=nullptr;
    HWND minimized=nullptr;
};

BOOL CALLBACK findNormal(HWND window,LPARAM data) {
    if (!IsWindowVisible(window) || !GetPropW(window,kNormalWindow) ||
        !IsWindowEnabled(window) || GetWindow(window,GW_OWNER)) return TRUE;
    auto& target=*reinterpret_cast<Target*>(data);
    DWORD pid=0;
    GetWindowThreadProcessId(window,&pid);
    HANDLE proc=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
    if (!proc) return TRUE;
    std::wstring image(32768,L'\0');
    DWORD size=DWORD(image.size());
    bool match=QueryFullProcessImageNameW(proc,0,image.data(),&size) &&
               !_wcsicmp(image.c_str(),target.host.c_str());
    CloseHandle(proc);
    if (!match) return TRUE;
    if (IsIconic(window)) {
        if (!target.minimized) target.minimized=window;
        return TRUE;
    }
    target.active=window;
    return FALSE;
}

bool activateExisting(const std::wstring& host) {
    // EnumWindows visits the frontmost windows first. Never decide based
    // on a title, an executable basename, or a stale process id.
    Target target{host};
    EnumWindows(findNormal,reinterpret_cast<LPARAM>(&target));
    const HWND w=target.active ? target.active : target.minimized;
    if (!w || !GetPropW(w,kNormalWindow)) return false;
    if (IsIconic(w)) ShowWindowAsync(w,SW_RESTORE);
    return SetForegroundWindow(w) || GetForegroundWindow()==w;
}

int failure(const wchar_t* message) {
    MessageBoxW(nullptr, message, L"Vesper", MB_OK | MB_ICONERROR);
    return 1;
}

// Only the app's two dedicated user shortcuts are created, and only on an
// explicit installer request. A previous Vesper.lnk is left untouched.
bool shortcut(bool desktop, const std::wstring& launcher) {
    const auto init = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (FAILED(init)) return false;
    PWSTR dir = nullptr;
    IShellLinkW* link = nullptr;
    IPersistFile* file = nullptr;
    IPropertyStore* store = nullptr;
    bool ok = false;
    if (SUCCEEDED(SHGetKnownFolderPath(desktop ? FOLDERID_Desktop : FOLDERID_Programs,
                                      KF_FLAG_CREATE, nullptr, &dir)) &&
        SUCCEEDED(CoCreateInstance(CLSID_ShellLink,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&link))) &&
        SUCCEEDED(link->SetPath(launcher.c_str())) &&
        SUCCEEDED(link->SetWorkingDirectory(folder(launcher).c_str())) &&
        SUCCEEDED(link->SetIconLocation(launcher.c_str(),0)) &&
        SUCCEEDED(link->SetDescription(L"Vesper Browser")) &&
        SUCCEEDED(link->QueryInterface(IID_PPV_ARGS(&file)))) {
        if (SUCCEEDED(link->QueryInterface(IID_PPV_ARGS(&store)))) {
            setString(store,PKEY_AppUserModel_ID,kAppId);
            store->Commit();
        }
        const std::wstring path = std::wstring(dir) + L"\\Vesper Browser.lnk";
        ok = SUCCEEDED(file->Save(path.c_str(), TRUE));
    }
    if (store) store->Release();
    if (file) file->Release();
    if (link) link->Release();
    CoTaskMemFree(dir);
    CoUninitialize();
    return ok;
}

bool isWebAddress(std::wstring_view arg) {
    auto has = [&](const wchar_t* word) {
        const auto size = wcslen(word);
        return arg.size() > size && !_wcsnicmp(arg.data(),word,size);
    };
    return has(L"https://") || has(L"http://");
}
bool openArgument(std::wstring& argument) {
    if (argument.empty() || argument.size() > 30000 ||
        argument.find_first_of(L"\r\n\t\"") != std::wstring::npos) return false;
    if (isWebAddress(argument)) return true;
    if (argument[0] == L'-' || argument[0] == L'/' || PathIsUNCW(argument.c_str())) return false;
    if (!regularFile(argument)) return false;
    std::wstring absolute(32768, L'\0');
    DWORD n = GetFullPathNameW(argument.c_str(),DWORD(absolute.size()),absolute.data(),nullptr);
    if (!n || n >= absolute.size() || PathIsUNCW(absolute.c_str())) return false;
    absolute.resize(n);
    const auto ext = PathFindExtensionW(absolute.c_str());
    if (_wcsicmp(ext,L".html") && _wcsicmp(ext,L".htm") && _wcsicmp(ext,L".xhtml")
        && _wcsicmp(ext,L".pdf")) return false;
    std::wstring url(32768, L'\0');
    DWORD length = DWORD(url.size());
    if (FAILED(UrlCreateFromPathW(absolute.c_str(),url.data(),&length,0))) return false;
    url.resize(length);
    argument = std::move(url);
    return true;
}
}

int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR,int) {
    using namespace vesper;
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR);
    const auto self = executable();
    if (self.empty()) return failure(L"Windows could not locate Vesper.");
    const auto engine = folder(self) + L"\\Core";
    const auto host = engine + L"\\Vesper.exe";
    const auto app = engine + L"\\browser\\application.ini";
    int count = 0;
    auto argv = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!argv) return 1;
    const auto is = [&](int i, const wchar_t* expected) {
        return i < count && !_wcsicmp(argv[i],expected);
    };
    if (count == 2 && (is(1,L"--start-link") || is(1,L"--desktop-link"))) {
        const bool desktop = is(1,L"--desktop-link");
        LocalFree(argv);
        return shortcut(desktop,self) ? 0 : 1;
    }
    const int maintenance=vesper::update::dispatch(count,argv,self);
    if(maintenance>=0){LocalFree(argv);return maintenance;}
    if (!regularFile(host) || !regularFile(app) || !regularFile(engine + L"\\browser\\omni.ja"))
        return failure(L"Vesper is missing some files. Run Vesper Setup again to repair the installation.");
    // Both Gecko's -app and the validated Windows -osint form must be
    // first. For an OS handoff, select the same app through XUL_APP_FILE
    // in the child process environment so -osint validation stays enabled.
    const bool osHandoff=count==3 && is(1,L"--open");
    std::wstring cmd = quote(host);
    if (!osHandoff) cmd += L" -app " + quote(app);
    if (count == 1) {
        if (activateExisting(host)) { LocalFree(argv); return 0; }
        cmd += L" -vesper-activate";
    } else if (count == 2 && is(1,L"--private")) {
        cmd += L" -private-window";
    } else if (count == 2 || (count == 3 && is(1,L"--open"))) {
        const bool external = count == 3;
        std::wstring target = argv[count - 1];
        if (!openArgument(target)) return failure(L"Vesper can open web addresses, local HTML files and PDFs.");
        // Use the browser's OS-integration validation for external links.
        cmd += external ? L" -osint -url " : L" -url ";
        cmd += quote(target);
    } else if (count != 1) {
        return failure(L"Open one address at a time.");
    }
    LocalFree(argv);
    if (cmd.size() >= 32767) return failure(L"That address is too long to open.");
    // The launcher selects the Vesper application, never an inherited -app or
    // profile override from another running Gecko-based browser.
    for (auto env : {L"XUL_APP_FILE",L"XRE_PROFILE_PATH",L"XRE_PROFILE_LOCAL_PATH",
                     L"XRE_BINARY_PATH",L"MOZ_APP_REMOTINGNAME"}) SetEnvironmentVariableW(env,nullptr);
    if (osHandoff && !SetEnvironmentVariableW(L"XUL_APP_FILE",app.c_str()))
        return failure(L"Windows could not select the Vesper application.");
    SetEnvironmentVariableW(L"MOZ_CRASHREPORTER_DISABLE",L"1");
    // Hold a marker only during cold startup. Gecko focuses the existing
    // normal window on a later plain activation. Links and explicit private
    // requests must always reach Gecko regardless of this marker.
    HANDLE starting=nullptr;
    if (count==1) {
        starting=CreateMutexW(nullptr,FALSE,L"Local\\Vesper.Gecko.Desktop.Starting");
        if (starting && GetLastError()==ERROR_ALREADY_EXISTS) {
            CloseHandle(starting);
            return 0;
        }
    }
    STARTUPINFOW start{sizeof(start)};
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(host.c_str(),cmd.data(),nullptr,nullptr,FALSE,0,nullptr,engine.c_str(),&start,&process))
        return failure(L"Windows could not start Vesper. Run Vesper Setup again.");
    CloseHandle(process.hThread);
    if (starting) {
        for (unsigned i=0;i<600;++i) {
            HANDLE ready=OpenMutexW(SYNCHRONIZE,FALSE,L"Local\\Vesper.Gecko.Desktop.InUse");
            if (ready) { CloseHandle(ready); break; }
            if (WaitForSingleObject(process.hProcess,50)!=WAIT_TIMEOUT) break;
        }
        CloseHandle(starting);
    }
    CloseHandle(process.hProcess);
    return 0;
}
