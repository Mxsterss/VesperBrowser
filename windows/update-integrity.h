// Windows CNG verification shared by the one-time and built-in update paths.
#pragma once
#include "shell.h"
#include <bcrypt.h>
#include <algorithm>
#include <cstdint>
#include <charconv>
#include <stdexcept>
#include <vector>

namespace vesper::update {
using Text=std::wstring;
using Bytes=std::vector<unsigned char>;
using Hash=std::array<unsigned char,32>;
struct Source { const char* path; const char* sha; };
#include "update.h"  // Generated at build time. No paths come from the network.
constexpr size_t Limit=256u*1024u*1024u;
constexpr size_t Count=std::size(baseline);
enum Code { Ok=0, WrongInstall=10, InUse=11, BadManifest=12, BadFile=13, WriteError=14,
            RollbackRequired=15, Cancelled=16, Older=17, Busy=18, BadBase=19, Failed=20 };
inline void check(bool condition,Code code=BadManifest) {
    if (!condition) throw code;
}
struct Handle {
    HANDLE value=INVALID_HANDLE_VALUE;
    explicit Handle(HANDLE h):value(h){}
    Handle(const Handle&)=delete;
    Handle& operator=(const Handle&)=delete;
    explicit operator bool() const {return value && value!=INVALID_HANDLE_VALUE;}
    void close(){if (*this) CloseHandle(value);value=INVALID_HANDLE_VALUE;}
    ~Handle(){close();}
};
inline Text wide(std::string_view ascii){return Text(ascii.begin(),ascii.end());}
inline Text entry(size_t i) {
    Text name=wide(baseline[i].path);
    std::replace(name.begin(),name.end(),L'/',L'\\');
    return name;
}
inline Text join(const Text& dir,const Text& leaf) {return dir+L"\\"+leaf;}
inline bool exists(const Text& path) {
    auto attrs=GetFileAttributesW(path.c_str());
    if (attrs!=INVALID_FILE_ATTRIBUTES) return true;
    DWORD err=GetLastError();
    check(err==ERROR_FILE_NOT_FOUND || err==ERROR_PATH_NOT_FOUND,WriteError);
    return false;
}
inline bool plain(const Text& path,bool directory=false) {
    const auto attrs=GetFileAttributesW(path.c_str());
    return attrs!=INVALID_FILE_ATTRIBUTES && !(attrs&FILE_ATTRIBUTE_REPARSE_POINT) &&
        bool(attrs&FILE_ATTRIBUTE_DIRECTORY)==directory;
}
inline void validatePath(const Text& base,const Text& path,bool requireFile=true) {
    check(path.starts_with(base+L"\\") && plain(base,true),WrongInstall);
    for(size_t p=base.size()+1;(p=path.find(L'\\',p))!=Text::npos;++p)
        check(plain(path.substr(0,p),true),WrongInstall);
    if(requireFile)check(plain(path),WrongInstall);
}
inline Bytes read(const Text& path,size_t max=Limit) {
    check(plain(path),BadFile);
    Handle h(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,
                         FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr));
    LARGE_INTEGER size{};
    BY_HANDLE_FILE_INFORMATION info{};
    check(h && GetFileInformationByHandle(h.value,&info) && !(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT)
          && GetFileSizeEx(h.value,&size) && size.QuadPart>=0 && uint64_t(size.QuadPart)<=max,BadFile);
    Bytes data(size_t(size.QuadPart));
    DWORD done=0;
    if(!data.empty())check(ReadFile(h.value,data.data(),DWORD(data.size()),&done,nullptr) && done==data.size(),BadFile);
    return data;
}
inline void writeNew(const Text& path,const Bytes& data) {
    Handle h(CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
    DWORD done=0;
    check(h && WriteFile(h.value,data.data(),DWORD(data.size()),&done,nullptr) &&
          done==data.size() && FlushFileBuffers(h.value),WriteError);
}
inline void replace(const Text& src,const Text& dst) {
    check(plain(src) && (!exists(dst)||plain(dst)) &&
          MoveFileExW(src.c_str(),dst.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH),WriteError);
}

template<size_t N>
inline std::array<unsigned char,N> hex(std::string_view value) {
    check(value.size()==N*2);
    const auto digit=[](char c)->unsigned char {
        if(c>='0' && c<='9')return c-'0';
        if(c>='a' && c<='f')return c-'a'+10;
        throw BadManifest;
    };
    std::array<unsigned char,N> out{};
    for(size_t i=0;i<N;i++)out[i]=static_cast<unsigned char>(digit(value[2*i])*16+digit(value[2*i+1]));
    return out;
}
struct Algorithm {
    BCRYPT_ALG_HANDLE h=nullptr;
    explicit Algorithm(LPCWSTR name) {check(BCryptOpenAlgorithmProvider(&h,name,nullptr,0)>=0);}
    ~Algorithm(){BCryptCloseAlgorithmProvider(h,0);}
};
inline Hash sha(const void* data,size_t size) {
    Hash digest{};
    Algorithm provider(BCRYPT_SHA256_ALGORITHM);
    check(size<=Limit && BCryptHash(provider.h,nullptr,0,(PUCHAR)data,ULONG(size),
                                   digest.data(),ULONG(digest.size()))>=0);
    return digest;
}
inline Hash sha(const Bytes& data){return sha(data.data(),data.size());}
inline Hash fileHash(const Text& path) {return sha(read(path));}
inline void verify(std::string_view body,std::string_view signature) {
    auto sig=hex<64>(signature);
    auto digest=sha(body.data(),body.size());
    Algorithm provider(BCRYPT_ECDSA_P256_ALGORITHM);
    struct {BCRYPT_ECCKEY_BLOB header;std::array<unsigned char,64> xy;} blob{
        {BCRYPT_ECDSA_PUBLIC_P256_MAGIC,32},hex<64>(publicKey)};
    static_assert(sizeof(blob)==sizeof(BCRYPT_ECCKEY_BLOB)+64);
    BCRYPT_KEY_HANDLE key=nullptr;
    check(BCryptImportKeyPair(provider.h,nullptr,BCRYPT_ECCPUBLIC_BLOB,&key,(PUCHAR)&blob,sizeof(blob),0)>=0);
    NTSTATUS status=BCryptVerifySignature(key,nullptr,digest.data(),ULONG(digest.size()),
                                          sig.data(),ULONG(sig.size()),0);
    BCryptDestroyKey(key);
    check(status>=0);
}
inline bool digits(std::string_view s){
    return !s.empty() && std::all_of(s.begin(),s.end(),[](char c){return c>='0'&&c<='9';});
}
inline size_t number(std::string_view s) {
    size_t n=0;
    auto result=std::from_chars(s.data(),s.data()+s.size(),n);
    check(result.ec==std::errc() && result.ptr==s.data()+s.size() && n<=Limit);
    return n;
}
inline std::string_view field(std::string_view& line,char delimiter=' ') {
    size_t i=line.find(delimiter);
    check(i>0 && i!=std::string_view::npos);
    auto f=line.substr(0,i);
    line.remove_prefix(i+1);
    return f;
}
struct Target {Hash digest;size_t length;};
struct Manifest {
    std::string build,version;
    std::array<Target,Count> files;
    explicit Manifest(const Bytes& bytes) {
        check(bytes.size()>=180 && bytes.size()<=32768 && bytes.back()=='\n');
        std::string_view raw(reinterpret_cast<const char*>(bytes.data()),bytes.size());
        auto body=raw.substr(0,raw.size()-129);
        verify(body,raw.substr(raw.size()-129,128));
        check(field(body,'\n')==updateMagic);
        auto release=field(body,'\n');
        build=field(release);
        version=release;
        check(build.size()==14 && digits(build) && version.size()<=14);
        for(int i=0;i<2;i++){
            auto n=field(release,'.');
            check(digits(n) && n.size()<=4);
        }
        check(digits(release) && release.size()<=4);
        check(field(body,'\n').size()<=12288);
        for(size_t i=0;i<Count;++i) {
            auto line=field(body,'\n');
            files[i].digest=hex<32>(field(line));
            files[i].length=number(field(line));
            auto object=field(line);
            auto size=number(field(line));
            if(object!="-"){ (void)hex<32>(object);check(size>0); }
            else check(size==0);
            check(files[i].length && line==baseline[i].path);
        }
        check(body.empty());
    }
};

// Only the offline updater uses VSP1. Every resulting byte is authenticated
// by the same signed digest used by Settings, before touching the installation.
inline Bytes applyPatch(const Bytes& source,const Bytes& patch,size_t length) {
    check(patch.size()>=12 && !memcmp(patch.data(),"VSP1",4) && length<=128*1024*1024,BadFile);
    size_t pos=4;
    auto next=[&](){
        check(pos+4<=patch.size(),BadFile);
        uint32_t n=0;memcpy(&n,patch.data()+pos,4);pos+=4;return n;
    };
    check(next()==length,BadFile);
    auto count=next();
    check(count<=100000,BadFile);
    Bytes out;out.reserve(length);
    for(uint32_t i=0;i<count;i++){
        auto offset=next();size_t n=next();
        check(n && n<=length-out.size(),BadFile);
        const auto& bytes=offset==UINT32_MAX?patch:source;
        size_t start=offset==UINT32_MAX?pos:size_t(offset);
        check(start+n<=bytes.size(),BadFile);
        out.insert(out.end(),bytes.data()+start,bytes.data()+start+n);
        if(offset==UINT32_MAX)pos+=n;
    }
    check(pos==patch.size() && out.size()==length,BadFile);
    return out;
}
} // namespace vesper::update
