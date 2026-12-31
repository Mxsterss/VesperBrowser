// Main-window and shortcut identity shared by the shell and browser process.
#pragma once
#ifndef UNICODE
#define UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shellapi.h>
#include <propvarutil.h>
#include <propkey.h>
#include <array>
#include <string>
#include <string_view>

namespace vesper {
constexpr wchar_t kAppId[] = L"Vesper.Browser.Desktop";
constexpr wchar_t kNormalWindow[] = L"Vesper.Browser.Desktop.NormalWindow";
inline std::wstring executable() {
    std::wstring path(32768, L'\0');
    DWORD n = GetModuleFileNameW(nullptr, path.data(), DWORD(path.size()));
    if (!n || n >= path.size()) return {};
    path.resize(n);
    return path;
}
inline std::wstring folder(const std::wstring& path) {
    auto pos = path.find_last_of(L"\\/");
    return pos == std::wstring::npos ? L"" : path.substr(0, pos);
}
inline bool setString(IPropertyStore* store, REFPROPERTYKEY key, const std::wstring& s) {
    PROPVARIANT value{};
    if (FAILED(InitPropVariantFromString(s.c_str(), &value))) return false;
    bool ok = SUCCEEDED(store->SetValue(key, value));
    PropVariantClear(&value);
    return ok;
}
inline bool regularFile(const std::wstring& path) {
    DWORD a = GetFileAttributesW(path.c_str());
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}
inline std::wstring quote(std::wstring_view arg) {
    // Follow CommandLineToArgvW rules for quoted strings and final slashes.
    std::wstring s = L"\"";
    size_t slash = 0;
    for (wchar_t c : arg) {
        if (c == L'\\') { ++slash; continue; }
        s.append(c == L'"' ? 2 * slash + 1 : slash, L'\\');
        slash = 0;
        s.push_back(c);
    }
    s.append(2 * slash, L'\\');
    return s + L'"';
}
} // namespace vesper
