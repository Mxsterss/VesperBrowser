// Apply an authenticated Windows application update without opening a profile.
// No network client, arbitrary destination, shell command or recursive deletion.
#include "update-integrity.h"
#include <cwchar>

namespace vesper::update {
namespace {
constexpr wchar_t installationKey[]=L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Vesper.Gecko.Desktop";
constexpr wchar_t updating[]=L"Local\\Vesper.Gecko.Desktop.Updating";
constexpr wchar_t transaction[]=L"Vesper Browser.transaction";
constexpr wchar_t receipt[]=L"Vesper.notes";
constexpr wchar_t journal[]=L"commit.v1";
constexpr wchar_t stamp[]=L"Vesper.stage";
constexpr wchar_t plan[]=L"plan.v1";
constexpr wchar_t repair[]=L"VesperRecovery.exe";
constexpr wchar_t bootstrap[]=L"--one-time-update";
constexpr wchar_t apply[]=L"--apply-update";
constexpr wchar_t recover[]=L"--recover-update";

Text localFolder(){
    PWSTR value=nullptr;
    check(SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData,KF_FLAG_DEFAULT,nullptr,&value)),WrongInstall);
    Text dir(value);CoTaskMemFree(value);
    return dir;
}
struct Paths {
    const Text parent=join(localFolder(),L"Programs");
    const Text app=join(parent,L"Vesper Browser");
    const Text exe=join(app,L"Vesper.exe");
    const Text host=join(app,L"Core\\Vesper.exe");
    const Text txn=join(parent,transaction);
    const Text marker=join(txn,journal);
    Text live(size_t i) const {return join(app,entry(i));}
    Text copy(size_t i,bool old) const {
        return join(txn,(old?L"old-":L"new-")+std::to_wstring(i)+L".dat");
    }
    void validate() const {
        wchar_t path[32768]{};
        DWORD n=sizeof(path);
        check(RegGetValueW(HKEY_CURRENT_USER,installationKey,L"InstallLocation",
                           RRF_RT_REG_SZ,nullptr,path,&n)==ERROR_SUCCESS &&
              !_wcsicmp(path,app.c_str()),WrongInstall);
        check(plain(parent,true) && plain(app,true),WrongInstall);
        for(size_t i=0;i<Count;++i) validatePath(app,live(i));
        if(exists(txn))check(plain(txn,true),WrongInstall);
    }
};
bool markerOpen(const wchar_t* name) {
    Handle h(OpenMutexW(SYNCHRONIZE,FALSE,name));
    return bool(h) || GetLastError()!=ERROR_FILE_NOT_FOUND;
}
struct Exclusive {
    Handle mutex;
    explicit Exclusive(const wchar_t* name):mutex(CreateMutexW(nullptr,FALSE,name)) {
        check(mutex && GetLastError()!=ERROR_ALREADY_EXISTS,Busy);
    }
};
void launch(const Text& file, const Text& arg=L"") {
    auto command=quote(file)+arg;
    STARTUPINFOW startup{sizeof(startup)};
    PROCESS_INFORMATION child{};
    check(CreateProcessW(file.c_str(),command.data(),nullptr,nullptr,FALSE,0,nullptr,
                         folder(file).c_str(),&startup,&child)!=FALSE,Failed);
    CloseHandle(child.hThread);CloseHandle(child.hProcess);
}
void safeErase(const Text& file) {
    if(plain(file))DeleteFileW(file.c_str());
}
Text part(const Text& dir,size_t i) {return join(dir,L"part-"+std::to_wstring(i)+L".dat");}

// Transaction cleanup is restricted to our exact internal file names.
// Never sweep a directory tree or follow a reparse point.
void discardStage(const Paths& p) {
    if (!plain(p.txn,true) || exists(p.marker))return;
    if (!plain(join(p.txn,stamp)) || read(join(p.txn,stamp),32)!=Bytes{'V','S','1'})return;
    for(size_t i=0;i<Count;++i){
        safeErase(p.copy(i,true));safeErase(p.copy(i,false));
        // A sharing violation on an original also protects its NTFS backup
        // link. Keep the stage stamp for the next attempt after it unlocks.
        if(exists(p.copy(i,true)) || exists(p.copy(i,false)))return;
    }
    for(auto name:{plan,repair,L"restore.tmp",L"replace.tmp",L"notes.tmp"}) safeErase(join(p.txn,name));
    if(!exists(join(p.txn,repair)) && !exists(join(p.txn,plan)) &&
       !exists(join(p.txn,L"replace.tmp")) && !exists(join(p.txn,L"notes.tmp"))){
        safeErase(join(p.txn,stamp));
        RemoveDirectoryW(p.txn.c_str());
    }
}
std::string buildID(const Bytes& raw) {
    std::string_view body(reinterpret_cast<const char*>(raw.data()),raw.size());
    auto i=body.find("\nBuildID=");
    check(i!=std::string_view::npos && body.find("\nProfile=Vesper/Gecko")!=std::string_view::npos,BadFile);
    i+=9;
    auto value=body.substr(i,14);
    check(value.size()==14 && digits(value) && i+14<body.size() && (body[i+14]=='\r'||body[i+14]=='\n'),BadFile);
    return std::string(value);
}
void checkVersion(const std::string& name,const Bytes& value,const Manifest& manifest) {
    if(name=="Core/browser/application.ini")check(buildID(value)==manifest.build,BadFile);
    if(name=="Vesper.txt"){
        const std::string expected="Vesper Browser "+manifest.version+"\r\n";
        check(value.size()>=expected.size() && std::equal(expected.begin(),expected.end(),value.begin()),BadFile);
    }
}
using Inventory=std::array<Hash,Count>;
void validateUser(const Paths& paths) {
    paths.validate();
    check(!markerOpen(L"Local\\Vesper.Gecko.Desktop.InUse") &&
          !markerOpen(L"Local\\Vesper.Gecko.Desktop.Starting"),InUse);
    // Check the host too, including the interval before its first window.
    for(const auto* exe:{&paths.host,&paths.exe}) {
        Handle h(CreateFileW(exe->c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,
                             FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        check(bool(h),InUse);
    }
}
void restore(const Paths& p,const Inventory& previous) {
    check(plain(p.txn,true),RollbackRequired);
    const auto bytes=read(p.marker,32768);
    const Manifest target(bytes);
    for(size_t index=Count;index>0;--index) {
        size_t i=index-1;
        const auto& was=previous[i];
        const auto& wanted=target.files[i].digest;
        if(was==wanted)continue;
        const Text path=p.live(i);
        validatePath(p.app,path);
        auto current=fileHash(path);
        if(current==was)continue;
        // Never overwrite an unexpected file if another program changed it.
        check(current==wanted,RollbackRequired);
        check(fileHash(p.copy(i,true))==was,RollbackRequired);
        replace(p.copy(i,true),path);
        check(fileHash(path)==was,RollbackRequired);
    }
    const Text note=join(p.app,receipt);
    if(plain(note) && read(note,32768)==bytes)safeErase(note);
    check(DeleteFileW(p.marker.c_str()),RollbackRequired);
    discardStage(p);
}

void applyOne(const Paths& p,size_t i,const Manifest& target) {
    const auto& digest=target.files[i].digest;
    const Text path=p.live(i);
    validatePath(p.app,path);
    auto bytes=read(p.copy(i,false));
    check(bytes.size()==target.files[i].length && sha(bytes)==digest,BadFile);
    checkVersion(baseline[i].path,bytes,target);
    // Keep an authenticated staging copy until the entire commit succeeds.
    const Text tmp=join(p.txn,L"replace.tmp");
    safeErase(tmp);
    writeNew(tmp,bytes);
    replace(tmp,path);
    check(fileHash(path)==digest,BadFile);
}

void finish(const Paths& p,const Manifest& target) {
    const auto pending=join(p.txn,L"notes.tmp");
    if(exists(pending)){
        check(read(pending,32768)==read(p.marker,32768),BadFile);
        const auto note=join(p.app,receipt);
        // Do not overwrite an unrelated user file, even at our receipt path.
        if(exists(note)){
            const Manifest previous(read(note,32768));
            check(previous.build<=target.build,BadFile);
        }
        replace(pending,note);
    }
    check(DeleteFileW(p.marker.c_str()),WriteError);
    const auto version=wide(target.version);
    RegSetKeyValueW(HKEY_CURRENT_USER,installationKey,L"DisplayVersion",REG_SZ,version.c_str(),
                    DWORD((version.size()+1)*sizeof(wchar_t)));
    discardStage(p);
}

// After power loss there is no trusted in-memory inventory of the old
// files. Complete the signed build, never execute an untrusted backup.
void recoverInterrupted(const Paths& p) {
    check(plain(p.txn,true) && read(join(p.txn,stamp),32)==Bytes{'V','S','1'},RollbackRequired);
    const Manifest target(read(p.marker,32768));
    check(buildID(read(join(p.app,L"Core\\browser\\application.ini"),16384))<=target.build,Older);
    std::vector<size_t> missing;
    for(size_t i=0;i<Count;++i){
        if(fileHash(p.live(i))==target.files[i].digest)continue;
        check(fileHash(p.copy(i,false))==target.files[i].digest,RollbackRequired);
        missing.push_back(i);
    }
    for(auto i:missing)applyOne(p,i,target);
    finish(p,target);
}

void install(const Paths& p,const Text& work,const Bytes& data,const Manifest& target,bool first) {
    validateUser(p);
    if(exists(p.marker))recoverInterrupted(p);
    const auto current=buildID(read(join(p.app,L"Core\\browser\\application.ini"),16384));
    check(target.build>current,Older);
    if(first)check(current==baselineBuild,BadBase);
    const Text existingReceipt=join(p.app,receipt);
    if(exists(existingReceipt)){
        const Manifest notes(read(existingReceipt,32768));
        check(notes.build<=current,BadFile);
    }
    discardStage(p);
    check(CreateDirectoryW(p.txn.c_str(),nullptr) && plain(p.txn,true),WriteError);
    writeNew(join(p.txn,stamp),Bytes{'V','S','1'});
    std::vector<size_t> changed;
    Inventory old{};
    try {
        // Only affected files are staged. The online path supplies full
        // bytes. The one-time patch derives its two archives locally.
        for(size_t i=0;i<Count;++i){
            const Text path=p.live(i);
            const auto& dest=target.files[i];
            auto original=read(path);
            old[i]=sha(original);
            if(first)check(old[i]==hex<32>(baseline[i].sha),BadBase);
            if(old[i]==dest.digest){
                check(original.size()==dest.length,BadFile);
                checkVersion(baseline[i].path,original,target);
                continue;
            }
            const std::string name=baseline[i].path;
            auto replacement=read(part(work,i));
            if(first && (name=="Core/omni.ja" || name=="Core/browser/omni.ja"))
                replacement=applyPatch(original,replacement,dest.length);
            check(replacement.size()==dest.length && sha(replacement)==dest.digest,BadFile);
            checkVersion(name,replacement,target);
            writeNew(p.copy(i,false),replacement);
            // On NTFS a second link retains the original timestamps, ACLs,
            // streams and identity if we must put the file back. No writes
            // are ever made through this link. Fall back to a checked copy
            // on volumes without hard links.
            const auto backup=p.copy(i,true);
            if(!CreateHardLinkW(backup.c_str(),path.c_str(),nullptr))
                check(CopyFileW(path.c_str(),backup.c_str(),TRUE),WriteError);
            check(fileHash(p.copy(i,false))==dest.digest && fileHash(p.copy(i,true))==old[i],WriteError);
            changed.push_back(i);
        }
        check(!changed.empty(),BadFile);
        writeNew(join(p.txn,plan),data);
        if(!first)writeNew(join(p.txn,L"notes.tmp"),data);
        validateUser(p);
        // Replace the launcher first so recovery is available even when the
        // very first upgrade is interrupted by a power failure.
        std::stable_partition(changed.begin(),changed.end(),[](size_t i){
            return std::string_view(baseline[i].path)=="Vesper.exe";
        });
        replace(join(p.txn,plan),p.marker);
        for(size_t i:changed) {
            const Text path=p.live(i);
            validatePath(p.app,path);
            check(fileHash(path)==old[i],BadFile);
            applyOne(p,i,target);
        }
        finish(p,target);
    } catch(...) {
        if(exists(p.marker)){
            try{restore(p,old);}catch(...){throw RollbackRequired;}
        }else discardStage(p);
        throw;
    }
}

void waitForQuit(const Paths& p,const Text& work,const wchar_t* arg) {
    wchar_t* end=nullptr;
    auto pid=wcstoul(arg,&end,10);
    check(pid && !*end && pid!=GetCurrentProcessId(),Cancelled);
    Handle parent(OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid));
    wchar_t path[32768]{};
    DWORD size=std::size(path);
    check(parent && QueryFullProcessImageNameW(parent.value,0,path,&size) &&
          !_wcsicmp(path,p.host.c_str()),Cancelled);
    writeNew(join(work,L"ready"),Bytes{1});
    for(int retry=0;retry<600;++retry){
        if(exists(join(work,L"cancel")))throw Cancelled;
        if(WaitForSingleObject(parent.value,200)==WAIT_OBJECT_0){
            check(plain(join(work,L"approved")) && !exists(join(work,L"cancel")),Cancelled);
            return;
        }
    }
    throw Cancelled;
}

const wchar_t* message(Code c){
    switch(c){
    case WrongInstall:return L"Vesper couldn’t verify the Windows installation. The update stopped.";
    case InUse:return L"Vesper is still running. Close all its windows before updating.";
    case BadManifest:case BadFile:case BadBase:return L"Vesper couldn’t verify the update files. Check the current version and try again.";
    case Older:return L"Vesper already has this build or a newer one.";
    case RollbackRequired:return L"The update was interrupted. Close other programs using Vesper, then open Vesper to recover the verified application files.";
    case Busy:return L"Another Vesper update or installation is running.";
    default:return L"The update couldn’t finish. Check free disk space and write access, then try again.";
    }
}

void worker(const Paths& paths,const Text& self,bool first,const wchar_t* pid,bool& restart) {
    Text work=folder(self);
    check(plain(work,true) && !_wcsicmp(self.c_str(),join(work,L"VesperUpdate.exe").c_str()),WrongInstall);
    const auto raw=read(join(work,L"stable.v1"),32768);
    const Manifest target(raw);
    paths.validate();
    if(!first){
        check(fileHash(paths.exe)==fileHash(self),BadFile);
        waitForQuit(paths,work,pid);
        restart=true;
    }
    {
        Exclusive lock(L"Local\\Vesper.Gecko.Setup");
        Exclusive exclusive(updating);
        install(paths,work,raw,target,first);
    }
}
} // namespace

// -1 continues regular browser startup. No paths can be supplied by a link.
int dispatch(int count,wchar_t** argv,const Text& self) {
    const bool first=count==2 && !wcscmp(argv[1],bootstrap);
    const bool manual=count==3 && !wcscmp(argv[1],apply);
    const bool repairing=count==2 && !wcscmp(argv[1],recover);
    bool restart=false;
    Code result=Ok;
    try {
        Paths p;
        if(first || manual){
            worker(p,self,first,manual?argv[2]:nullptr,restart);
        } else if(repairing){
            check(!_wcsicmp(self.c_str(),join(p.txn,repair).c_str()) && plain(p.txn,true),WrongInstall);
            Exclusive lock(L"Local\\Vesper.Gecko.Setup");
            Exclusive exclusive(updating);
            p.validate();
            check(fileHash(p.exe)==fileHash(self),BadFile);
            for(unsigned i=0;;++i){
                try {validateUser(p);break;}
                catch(Code code){ if(code!=InUse || i==50)throw;Sleep(100); }
            }
            recoverInterrupted(p);restart=true;
        } else {
            if(markerOpen(updating))throw Busy;
            if(_wcsicmp(p.exe.c_str(),self.c_str()) || !exists(p.txn))return -1;
            check(plain(p.txn,true),WrongInstall);
            if(!exists(p.marker)){
                if(plain(join(p.txn,repair)) && !markerOpen(L"Local\\Vesper.Gecko.Setup"))discardStage(p);
                return -1;
            }
            p.validate();
            const Text temp=join(p.txn,repair);
            safeErase(temp);
            check(CopyFileW(self.c_str(),temp.c_str(),TRUE) && fileHash(temp)==fileHash(self),WriteError);
            launch(temp,L" --recover-update");
            return 0;
        }
    }catch(Code c){result=c;}catch(...){result=Failed;}
    if(first || result==Cancelled)return int(result);
    if(result!=Ok){
        if(manual && !restart)return int(result);
        MessageBoxW(nullptr,message(result),L"Vesper update",MB_OK|MB_ICONWARNING);
    }
    if(restart && result!=RollbackRequired && result!=Busy && result!=InUse){
        try{launch(Paths().exe);}catch(...){return int(Failed);}
    }
    return int(result);
}
} // namespace vesper::update
