#!/usr/bin/env python3
"""Build a versioned per-user Vesper installer on Linux with LLVM-MinGW."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.parse
import urllib.request
import zipfile
import fork
import omni
import stage
import webpayload

ROOT=fork.ROOT
VERSION=fork.VER
META=json.loads((ROOT/'engine/release.json').read_text())
MOZILLA='https://archive.mozilla.org/pub/firefox/releases/'+META['version']+'/'
SDK='https://github.com/ip7z/7zip/releases/download/26.06/lzma2606.7z'
SDK_SHA256='1d9da340870b12712e9068be178a4436fbad785486b62aed6e2aa88ea1e3bb65'
NAME='Vesper-'+VERSION+'-'
SEVEN=os.environ.get('VESPER_7Z','7z')


def get(url,cache,algorithm,digest,download=True):
    path=cache/url.split('/')[-1]
    if not path.is_file() and download:
        print('Downloading',url,flush=True)
        with tempfile.NamedTemporaryFile(dir=cache,delete=False) as t:
            try:
                with urllib.request.urlopen(url,timeout=120) as conn:
                    shutil.copyfileobj(conn,t)
                t.flush()
                with open(t.name,'rb') as f:
                    if hashlib.file_digest(f,algorithm).hexdigest()!=digest:
                        raise ValueError(f'Unexpected {algorithm} for downloaded media')
                Path(t.name).replace(path)
            finally:
                Path(t.name).unlink(missing_ok=True)
    with path.open('rb') as f:
        if hashlib.file_digest(f,algorithm).hexdigest()!=digest:
            raise ValueError(f'Bad {algorithm} hash of {path.name}. Refusing to unpack.')
    return path


def run(cmd,**kwargs):
    subprocess.run([str(x) for x in cmd],check=True,cwd=ROOT,**kwargs)


def pack(z,name,data,executable=False):
    rec=zipfile.ZipInfo(name,(2026,12,18,0,0,0))
    rec.external_attr=(0o100755 if executable else 0o100644)<<16
    z.writestr(rec,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)


def legal(out,changes):
    folder=out/'Licenses'
    shutil.copytree(ROOT/'assets/licenses',folder)
    for f in ('engine/NOTICE.txt','engine/MPL-2.0.txt','LICENSE'):
        shutil.copyfile(ROOT/f,folder/Path(f).name)
    with zipfile.ZipFile(folder/'Modified-Source.zip','w') as archive:
        for location,entries in changes.items():
            items,_=omni.read(out/'Core'/location)
            for name in sorted(entries):
                if not entries[name]['before'] or not name.endswith(('.mjs','.ftl','.css','.js','.html','.xhtml','.properties','.svg','.xml')):
                    continue
                pack(archive,location+'/'+name,items[name])
        for name in ('tools/fork.py','tools/shell-resources.mjs','tools/update_metadata.py',
                     'engine/baseline.sha256','engine/update-public.hex','engine/MPL-2.0.txt',
                     'engine/release.json'):
            pack(archive,name,(ROOT/name).read_bytes())
        pack(archive,'changes.json',json.dumps(changes,sort_keys=True,indent=2).encode())


def source_members():
    members=['LICENSE','VERSION','package.json','package-lock.json','README.md','.gitignore','.gitattributes']
    if (ROOT/"TODO.md").is_file():members.append("TODO.md")
    # Exclude local credentials, profiles and builds even when the source
    # package is created outside a Git checkout.
    extensions=set('bmp cpp css h hex html ico ini jpg js json md mjs nsi png py rc sh sha256 svg txt woff2 xhtml'.split())
    private={'logins.json','prefs.js','user.js','extensions.json','search.json','containers.json',
             'profiles.ini','installs.ini','sessionstore.json','cookies.json','bookmarks.html'}
    for directory in ['app','assets','engine','installer','tests','tools','windows','docs']:
        if (ROOT/directory).is_symlink():raise ValueError('Unexpected link in source')
        for name,p in webpayload.files(ROOT/directory):
            if any(x.startswith('.') or x.lower() in {'__pycache__','profile','profiles','private','node_modules'}
                   for x in Path(name).parts):continue
            if p.suffix[1:] not in extensions or p.name.lower() in private:continue
            members.append(directory+'/'+name)
    for name in sorted(members):
        p=ROOT/name
        if p.resolve()!=p or not p.is_file():
            raise ValueError('Unexpected link or missing source file '+name)
        yield name,p


def create_source(out):
    with zipfile.ZipFile(out/(NAME+'Source.zip'),'w') as z:
        for name,p in source_members():
            pack(z,'vesper/'+name,p.read_bytes(),name.endswith('.sh'))


def listfiles(work,s):
    entries=list(webpayload.files(s))
    (work/'Application-SHA256.txt').write_text(''.join(f'{webpayload.file_hash(p)}  {name}\n' for name,p in entries))
    # No recursive deletion of a user's installation directory.
    paths=['!macro ClearVesper dir']
    dest='$'+'{dir}'
    for name,p in entries:
        win=name.replace('/','\\')
        paths.append('  Delete "'+dest+'\\'+win+'"')
    folders=sorted((p.relative_to(s) for p in s.rglob('*') if p.is_dir()),key=lambda p:(-len(p.parts),str(p)))
    for path in folders:
        win=str(path).replace('/','\\')
        paths.append('  RMDir "'+dest+'\\'+win+'"')
    paths+=['  Delete "'+dest+'\\Uninstall.exe"', '  Delete "'+dest+'\\VesperSetup.stage"',
            '  RMDir "'+dest+'"','!macroend']
    # Check every directory the installer will traverse. Never follow a
    # directory junction when cleaning up a staged or existing application.
    paths+=['!macro CheckFolders dir invalid']
    for path in ['', *reversed(folders)]:
        suffix='\\'+str(path).replace('/','\\') if path else ''
        paths.append('  !insertmacro PlainDirectory "'+dest+suffix+'" "${invalid}"')
    paths.append('!macroend')
    (work/'files.nsh').write_text('\n'.join(paths)+'\n')
    print('Application files',len(entries),flush=True)


def prepare(work,cache,online=True,download=True):
    # Gecko compares the app and platform build IDs on startup. A new Vesper
    # build must invalidate the last version's UI cache, even on the same Gecko.
    if 'BuildID='+META['appBuildID'] not in (ROOT/'engine/application.ini').read_text().splitlines():
        raise ValueError('Vesper application build ID does not match the release metadata')
    entry=META['win64']
    image=get(MOZILLA+'win64/en-US/'+urllib.parse.quote(entry['name']),cache,'sha512',entry['sha512'],download)
    if image.stat().st_size!=entry['size']:raise ValueError('Different media size')
    if online: sdk=get(SDK,cache,'sha256',SDK_SHA256,download)
    root=work/'application'
    web=work/'web'
    if root.exists() or web.exists(): raise ValueError('Please use an empty work directory')
    with tempfile.TemporaryDirectory(dir=work) as temp:
        pristine=Path(temp)/'core'
        run([SEVEN,'x','-y','-bd','-bso0',image,'core/*','-o'+temp])
        if webpayload.file_hash(pristine/'firefox.exe')!=META['shellSha256']:
            raise ValueError('Unknown Firefox shell')
        if 'BuildID='+META['buildID'] not in (pristine/'platform.ini').read_text():
            raise ValueError('Unknown build id')
        changes=stage.stage(pristine,root/'Core',True)
        run(['bash','windows/build.sh',root])
        legal(root,changes)
        (root/'Vesper.txt').write_text('Vesper Browser '+VERSION+'\r\nSee Licenses/NOTICE.txt for source, licensing and update information.\r\n')
        listfiles(work,root)
        if online:
            webpayload.make(pristine,root,web,image,META)
            run([SEVEN,'x','-y','-bd','-bso0',sdk,'C/*','-o'+temp])
            run(['bash','installer/build-web.sh',Path(temp)/'C',web])
    print('Application ready at',root,flush=True)


def package(work,out,kind,cache=None):
    if kind=='online':name=NAME+'WebSetup-x64.exe'
    elif kind in ('offline','bundled'):name=NAME+'Setup-x64.exe'
    else: raise ValueError(kind)
    binary=out/name
    flags=['-DWEB'] if kind=='online' else []
    if kind=='bundled':
        entry=META['win64']
        image=get(MOZILLA+'win64/en-US/'+urllib.parse.quote(entry['name']),cache,'sha512',entry['sha512'],False)
        flags=['-DWEB','-DBUNDLED='+str(image)]
    run([os.environ.get('MAKENSIS','makensis'),'-V2',*flags,'-DVER='+VERSION,
         '-DWORK='+str(work),'-DSRC='+str(ROOT),'-DOUTPUT='+str(binary),ROOT/'installer/setup.nsi'])
    print(binary,binary.stat().st_size,'bytes',flush=True)
    if kind=='online':
        with zipfile.ZipFile(binary.with_suffix('.zip'),'w') as z:
            pack(z,name,binary.read_bytes())
            pack(z,'Read me.txt',(ROOT/'installer/ReadMe.txt').read_bytes())
            pack(z,'Using Vesper.txt',(ROOT/'docs/Windows.txt').read_bytes())
    shutil.copyfile(work/'Application-SHA256.txt',out/'Application-SHA256.txt')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache',type=Path,default=ROOT/'cache')
    parser.add_argument('--work',type=Path,default=ROOT/'build')
    parser.add_argument('--out',type=Path,default=ROOT/'release')
    parser.add_argument('--no-download',action='store_true')
    parser.add_argument('--no-web',action='store_true')
    parser.add_argument('--step',choices=['prepare','source','offline','online','bundled','all'],default='all')
    args=parser.parse_args()
    work,cache,out=[p.resolve() for p in (args.work,args.cache,args.out)]
    for p in (work,cache,out): p.mkdir(parents=True,exist_ok=True)
    if args.step in ('prepare','all'):prepare(work,cache,not args.no_web,not args.no_download)
    if args.step in ('source','all'):create_source(out)
    if args.step in ('online','all') and not args.no_web:package(work,out,'online')
    if args.step=='offline' or (args.step=='all' and args.no_web):package(work,out,'offline')
    if args.step=='bundled' or (args.step=='all' and not args.no_web):package(work,out,'bundled',cache)


if __name__=='__main__':main()
