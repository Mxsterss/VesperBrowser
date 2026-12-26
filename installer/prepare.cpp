// Make a fully verified local staging tree for the small Windows installer.
// The upstream setup is only read as an archive and is never executed.
// Neither paths nor code can be supplied by a network response.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <commctrl.h>
#include <cwchar>
#include <winhttp.h>
#include <bcrypt.h>
#include <algorithm>
#include <array>
#include <cstring>
#include <span>
#include <string>
#include <vector>
#include <cstdint>
#include <memory>
#include <map>
#include "7z.h"
#include "7zCrc.h"
#include "7zAlloc.h"

namespace {
using Bytes = std::vector<unsigned char>;
using Span = std::span<const unsigned char>;
using Text = std::wstring;
struct Entry {
    const wchar_t* path;
    const wchar_t* member;
    const wchar_t* patch;
    unsigned length;
    const char* sha256;
};
struct Mapping { unsigned first, last, dest; };
struct Upgrade {
    const wchar_t* patch;
    unsigned length;
    const char* sha256;
    std::span<const Mapping> ranges;
};
#include "plan.h"

// An interactive wizard supplies its own InstallFiles page handle. Silent
// installs have no window. Only update the standard NSIS controls in this page.
class Progress {
    HWND label=nullptr;
    HWND bar=nullptr;
    DWORD_PTR extent=0;
    int last=-1;
    static bool kind(HWND hwnd, const wchar_t* expected) {
        wchar_t name[48]{};
        return hwnd && GetClassNameW(hwnd,name,48) && !_wcsicmp(name,expected);
    }
    static DWORD_PTR send(HWND hwnd,UINT message,WPARAM a,LPARAM b) {
        DWORD_PTR result=0;
        if (hwnd) SendMessageTimeoutW(hwnd,message,a,b,SMTO_ABORTIFHUNG|SMTO_BLOCK,150,&result);
        return result;
    }
public:
    void attach(const wchar_t* handle) {
        if (!handle || !*handle) return;
        HWND page=reinterpret_cast<HWND>(static_cast<UINT_PTR>(std::wcstoull(handle,nullptr,0)));
        if (!kind(page,L"#32770") || !kind(GetParent(page),L"#32770")) return;
        HWND status=GetDlgItem(page,1006), progress=GetDlgItem(page,1004);
        if (!kind(status,L"Static") || !kind(progress,L"msctls_progress32")) return;
        label=status;bar=progress;
        extent=send(bar,PBM_GETRANGE,FALSE,0);
    }
    void show(int percent,const Text& text) {
        if (!label || last==percent) return;
        last=percent;
        send(label,WM_SETTEXT,0,reinterpret_cast<LPARAM>(text.c_str()));
        if (extent) send(bar,PBM_SETPOS,extent*(15+percent*80/100)/100,0);
    }
} progress;

struct File {
    HANDLE value;
    ~File() { if (value != INVALID_HANDLE_VALUE) CloseHandle(value); }
};
struct Web {
    HINTERNET value;
    ~Web() { if (value) WinHttpCloseHandle(value); }
};

bool readLocal(const Text& path, Bytes& data, unsigned limit, bool exact) {
    File file{CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
        FILE_FLAG_SEQUENTIAL_SCAN|FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
    LARGE_INTEGER size{};
    if (file.value==INVALID_HANDLE_VALUE || GetFileType(file.value)!=FILE_TYPE_DISK ||
        !GetFileSizeEx(file.value,&size) || size.QuadPart<1 || size.QuadPart>limit ||
        (exact && size.QuadPart!=limit)) return false;
    data.resize(size_t(size.QuadPart));
    DWORD n=0;
    return ReadFile(file.value,data.data(),DWORD(data.size()),&n,nullptr) && n==data.size();
}
bool writeLocal(const Text& path, Span data) {
    const auto parent=path.substr(0,path.find_last_of(L'\\'));
    int created=SHCreateDirectoryExW(nullptr,parent.c_str(),nullptr);
    if (created!=ERROR_SUCCESS && created!=ERROR_ALREADY_EXISTS && created!=ERROR_FILE_EXISTS) return false;
    File file{CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,
        FILE_FLAG_SEQUENTIAL_SCAN|FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
    DWORD n=0;
    return file.value!=INVALID_HANDLE_VALUE &&
        WriteFile(file.value,data.data(),DWORD(data.size()),&n,nullptr) && n==data.size();
}

bool verify(Span bytes,const char* expected,bool full=false) {
    BCRYPT_ALG_HANDLE alg=nullptr;
    BCRYPT_HASH_HANDLE state=nullptr;
    std::array<unsigned char,64> hash{};
    const unsigned len=full?64:32;
    if (strlen(expected)!=2*len || BCryptOpenAlgorithmProvider(&alg,full?BCRYPT_SHA512_ALGORITHM:BCRYPT_SHA256_ALGORITHM,
        nullptr,0)<0) return false;
    bool ok=BCryptCreateHash(alg,&state,nullptr,0,nullptr,0,0)>=0 &&
       BCryptHashData(state,const_cast<PUCHAR>(bytes.data()),ULONG(bytes.size()),0)>=0 &&
       BCryptFinishHash(state,hash.data(),len,0)>=0;
    if (state) BCryptDestroyHash(state);
    BCryptCloseAlgorithmProvider(alg,0);
    constexpr char digits[]="0123456789abcdef";
    for (unsigned i=0;i<len && ok;++i) {
        ok=expected[2*i]==digits[hash[i]>>4] && expected[2*i+1]==digits[hash[i]&15];
    }
    return ok;
}

Text configuredProxy() {
    // Also support shells with an explicit HTTPS_PROXY and no system proxy.
    // Do not parse or forward credentials, paths or query strings.
    std::array<wchar_t,2048> value{};
    DWORD n=GetEnvironmentVariableW(L"HTTPS_PROXY",value.data(),DWORD(value.size()));
    if (!n || n>=value.size()) return {};
    Text proxy(value.data(),n);
    if (_wcsnicmp(proxy.c_str(),L"http://",7)!=0) return {};
    proxy.erase(0,7);
    if (!proxy.empty() && proxy.back()==L'/') proxy.pop_back();
    if (proxy.find_first_not_of(L"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-.[]:")!=Text::npos) return {};
    return proxy;
}

bool download(Bytes& bytes,const Text& proxy={}) {
    // System HTTPS stack, OS proxy and default certificate validation.
    Web net{WinHttpOpen(L"Vesper Setup/0.5",proxy.empty()?WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY:WINHTTP_ACCESS_TYPE_NAMED_PROXY,
        proxy.empty()?WINHTTP_NO_PROXY_NAME:proxy.c_str(),WINHTTP_NO_PROXY_BYPASS,0)};
    if (!net.value) net.value=WinHttpOpen(L"Vesper Setup/0.5",WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
        WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0);
    if (!net.value) return false;
    WinHttpSetTimeouts(net.value,20000,25000,30000,60000);
    Web server{WinHttpConnect(net.value,L"archive.mozilla.org",INTERNET_DEFAULT_HTTPS_PORT,0)};
    if (!server.value) return false;
    Web request{WinHttpOpenRequest(server.value,L"GET",kPath,nullptr,WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_SECURE|WINHTTP_FLAG_REFRESH)};
    if (!request.value) return false;
    DWORD noRedirect=WINHTTP_DISABLE_REDIRECTS;
    WinHttpSetOption(request.value,WINHTTP_OPTION_DISABLE_FEATURE,&noRedirect,sizeof(noRedirect));
    if (!WinHttpSendRequest(request.value,WINHTTP_NO_ADDITIONAL_HEADERS,0,WINHTTP_NO_REQUEST_DATA,0,0,0) ||
        !WinHttpReceiveResponse(request.value,nullptr)) return false;
    DWORD code=0,size=sizeof(code);
    if (!WinHttpQueryHeaders(request.value,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_HEADER_NAME_BY_INDEX,&code,&size,WINHTTP_NO_HEADER_INDEX) || code!=200) return false;
    bytes.resize(kLength);
    DWORD got=0;
    while (got<kLength) {
        DWORD n=0;
        if(!WinHttpReadData(request.value,bytes.data()+got,(std::min)(DWORD(262144),kLength-got),&n) || !n) return false;
        got+=n;
        const auto value=unsigned((uint64_t(got)*100)/kLength);
        progress.show(int(value*60/100),L"Downloading browser engine... "+std::to_wstring(value)+L"%");
    }
    unsigned char extra;
    DWORD n=0;
    return WinHttpReadData(request.value,&extra,1,&n) && !n;
}

// Read only from memory that has already passed the exact pinned media hash.
struct Source {
    ISeekInStream vt;
    Span bytes;
    mutable size_t pos;
    explicit Source(Span data):vt{read,seek},bytes(data),pos(0) {}
    static SRes read(ISeekInStreamPtr stream,void* out,size_t* n) {
        const auto& s=*reinterpret_cast<const Source*>(stream);
        *n=std::min(*n,s.bytes.size()-s.pos);
        if (*n) std::memcpy(out,s.bytes.data()+s.pos,*n);
        s.pos+=*n;
        return SZ_OK;
    }
    static SRes seek(ISeekInStreamPtr stream,Int64* pos,ESzSeek mode) {
        const auto& s=*reinterpret_cast<const Source*>(stream);
        Int64 start=mode==SZ_SEEK_SET?0:mode==SZ_SEEK_CUR?Int64(s.pos):Int64(s.bytes.size());
        if (*pos< -start || *pos>Int64(s.bytes.size())-start) return SZ_ERROR_FAIL;
        *pos+=start;
        s.pos=size_t(*pos);
        return SZ_OK;
    }
};
static_assert(offsetof(Source,vt)==0);

class Archive {
    ISzAlloc alloc{SzAlloc,SzFree};
    Source input;
    CLookToRead2 stream{};
    Bytes buffer;
    CSzArEx db{};
    UInt32 block=UINT32_MAX;
    Byte* output=nullptr;
    size_t capacity=0;
    std::map<Text, UInt32> index;
  public:
    explicit Archive(Span bytes):input(bytes),buffer(1<<18) {
        CrcGenerateTable();
        LookToRead2_CreateVTable(&stream,0);
        stream.buf=buffer.data();
        stream.bufSize=buffer.size();
        stream.realStream=&input.vt;
        LookToRead2_INIT(&stream);
        SzArEx_Init(&db);
    }
    ~Archive() {
        ISzAlloc_Free(&alloc,output);
        SzArEx_Free(&db,&alloc);
    }
    bool open() {
        if (SzArEx_Open(&db,&stream.vt,&alloc,&alloc)!=SZ_OK) return false;
        for (UInt32 i=0;i<db.NumFiles;i++) {
            if (SzArEx_IsDir(&db,i)) continue;
            const size_t n=SzArEx_GetFileNameUtf16(&db,i,nullptr);
            if (!n || n>2048) return false;
            std::vector<UInt16> name(n);
            if (SzArEx_GetFileNameUtf16(&db,i,name.data())!=n) return false;
            Text key(name.begin(),name.end()-1);
            std::replace(key.begin(),key.end(),L'\\',L'/');
            if (!index.emplace(key,i).second) return false;
        }
        return true;
    }
    bool member(const wchar_t* name,Span& bytes) {
        const auto found=index.find(name);
        if (found==index.end()) return false;
        size_t offset=0,len=0;
        if (SzArEx_Extract(&db,&stream.vt,found->second,&block,&output,&capacity,&offset,&len,&alloc,&alloc)!=SZ_OK ||
            offset>capacity || len>capacity-offset) return false;
        bytes=Span(output+offset,len);
        return true;
    }
};

bool patch(Span src,const Text& location,unsigned length,Bytes& result,
           const Upgrade* upgrade=nullptr) {
    Bytes delta;
    if (!readLocal(location,delta,24u<<20,false) || delta.size()<12 || memcmp(delta.data(),"VSP1",4)) return false;
    auto word=[&](size_t pos){uint32_t n=0;std::memcpy(&n,delta.data()+pos,4);return n;};
    if (word(4)!=length || word(8)>100000u) return false;
    result.resize(length);
    size_t p=12, cursor=0;
    for (unsigned i=0; i<word(8); ++i) {
        if (p+8>delta.size()) return false;
        unsigned offset=word(p);
        const unsigned size=word(p+4);
        p+=8;
        if (!size || size>length-cursor) return false;
        if (offset==UINT32_MAX) {
            if (size>delta.size()-p) return false;
            std::memcpy(result.data()+cursor,delta.data()+p,size);
            p+=size;
        } else {
            if (upgrade) {
                const auto ranges=upgrade->ranges;
                auto region=std::find_if(ranges.begin(),ranges.end(),[&](const Mapping& m){
                    return offset>=m.first && offset<m.last && size<=m.last-offset;
                });
                if (region==ranges.end()) return false;
                offset=region->dest+(offset-region->first);
            }
            if (offset>src.size() || size>src.size()-offset) return false;
            std::memcpy(result.data()+cursor,src.data()+offset,size);
        }
        cursor+=size;
    }
    return p==delta.size() && cursor==length;
}

// Read the old tree only. Verify each complete output in memory against the
// exact same release manifest as a fresh setup before writing any file. The
// local source tree supplies neither names nor code to run. A mismatch falls
// back to the original media path without a partially patched staging area.
constexpr int kNeedMedia=-1;
int reuse(const Text& stage,const Text& base,const Text& installed) {
    std::vector<std::pair<Text,Bytes>> ready;
    unsigned done=0;
    for (const auto& entry:kFiles) {
        Text relative=Text(L"\\")+entry.path;
        std::replace(relative.begin(),relative.end(),L'/',L'\\');
        Text target=stage+relative;
        Bytes data;
        progress.show(5+int(70*done++/std::size(kFiles)),L"Checking installed Vesper files...");
        if (!*entry.member) {
            if (!readLocal(target,data,entry.length,true) || !verify(data,entry.sha256)) return 14;
            continue;
        }
        const Text input=installed+relative;
        if (!readLocal(input,data,entry.length,true) || !verify(data,entry.sha256)) {
            if (!*entry.patch) return kNeedMedia;
            auto source=std::find_if(std::begin(kSources),std::end(kSources),
                [&](const Upgrade& it){return std::wcscmp(it.patch,entry.patch)==0;});
            if (source==std::end(kSources)) return kNeedMedia;
            Bytes old;
            if (!readLocal(input,old,source->length,true) || !verify(old,source->sha256) ||
                !patch(old,base+L"\\"+entry.patch,entry.length,data,source) ||
                !verify(data,entry.sha256)) return kNeedMedia;
        }
        ready.emplace_back(std::move(target),std::move(data));
    }
    done=0;
    for (const auto& [path,data]:ready) {
        progress.show(75+int(25*done++/ready.size()),L"Installing the verified update...");
        if (!writeLocal(path,data)) return 18;
    }
    return 0;
}

int assemble(const Text& stage,const Text& base,const Text& media,const Text& installed) {
    Bytes bytes;
    const bool offline=media==L"@bundled";
    const Text cache=offline?base+L"\\runtime.bin":media+L"\\"+kFile;
    if (offline || GetFileAttributesW(cache.c_str())!=INVALID_FILE_ATTRIBUTES) {
        if (!readLocal(cache,bytes,kLength,true)) return 12;
    } else {
        if (!installed.empty()) {
            int result=reuse(stage,base,installed);
            if (result!=kNeedMedia) return result;
        }
        if (!download(bytes)) {
            const auto proxy=configuredProxy();
            if (proxy.empty() || !download(bytes,proxy)) return 11;
        }
    }
    progress.show(61,L"Verifying browser engine...");
    if (bytes.size()!=kLength || !verify(bytes,kDigest,true)) return 12;
    progress.show(65,L"Unpacking browser engine...");
    Archive archive(Span(bytes).subspan(kArchiveStart));
    if (!archive.open()) return 13;
    unsigned complete=0;
    for (const auto& entry:kFiles) {
        const auto idx=complete++;
        if (idx) progress.show(66+int(34*idx/std::size(kFiles)),L"Preparing Vesper... "+
            std::to_wstring(idx)+L" of "+std::to_wstring(std::size(kFiles))+L" files verified");
        Text path=stage+L"\\"+entry.path;
        std::replace(path.begin(),path.end(),L'/',L'\\');
        Bytes data;
        if (!*entry.member) {
            if (!readLocal(path,data,entry.length,true) || !verify(data,entry.sha256)) return 14;
            continue;
        }
        Span item;
        if (!archive.member(entry.member,item)) return 15;
        if (*entry.patch) {
            if (!patch(item,base+L"\\"+entry.patch,entry.length,data)) return 16;
            item=Span(data);
        }
        if (item.size()!=entry.length || !verify(item,entry.sha256)) return 17;
        if (!writeLocal(path,item)) return 18;
    }
    return 0;
}
} // namespace

int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR,int) {
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32|LOAD_LIBRARY_SEARCH_APPLICATION_DIR);
    int argc=0;
    auto argv=CommandLineToArgvW(GetCommandLineW(),&argc);
    int result=19;
    try {
        if (argv && argc>=3 && argc<=5) {
            if (argc>=4) progress.attach(argv[3]);
            Text app=argv[0],root=argv[1],media=argv[2];
            result=assemble(root,app.substr(0,app.find_last_of(L'\\')),media,
                            argc==5?argv[4]:L"");
        }
    } catch (const std::bad_alloc&) {result=20;}
      catch (...) {result=21;}
    if (argv) LocalFree(argv);
    return result;
}
