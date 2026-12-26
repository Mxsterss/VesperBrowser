#!/usr/bin/env python3
"""Stage Vesper for one target from an unpacked, verified Gecko release."""
import argparse
import json
import os
import shutil
import subprocess
import stat
from pathlib import Path
import fork

ROOT = fork.ROOT
IGNORE = {'extracted', 'distribution', 'uninstall', 'private_browsing.exe', 'updater', 'updater.exe',
          'updater.ini','firefox.VisualElementsManifest.xml','private_browsing.VisualElementsManifest.xml',
          'application.ini','default-browser-agent.exe','maintenanceservice.exe','maintenanceservice_installer.exe',
          'update-settings.ini','precomplete','removed-files','firefox.exe.sig','Vesper.exe','dev.js',
          'confused_fox.pdf','omni.ja','desktop-launcher','pingsender.exe','msixcomserver.dll'}


def copy_files(src, out, win, links=False):
    for parent, subdirs, files in os.walk(src):
        subdirs[:] = sorted(f for f in subdirs if f not in IGNORE)
        rel = Path(parent).relative_to(src)
        (out / rel).mkdir(exist_ok=True,parents=True)
        for name in sorted(files):
            if name in IGNORE or 'VisualElements' in rel.parts or rel.parts[:3] == ('browser','chrome','icons'):
                continue
            if win and name == 'firefox.exe':
                new = 'Vesper.exe'
            elif not win and name in ('firefox', 'firefox-bin'):
                new = name.replace('firefox','vesper')
            else:
                new = name
            target = out / rel / new
            if links and new == name:
                os.link(Path(parent)/name,target)
            else:
                shutil.copy2(Path(parent)/name,target)
    shutil.copyfile(ROOT/'engine/application.ini',out/'browser/application.ini')
    if win:
        subprocess.run(["node",str(ROOT/"tools/shell-resources.mjs"),str(src/"firefox.exe"),str(out/"Vesper.exe")],check=True)
        icondir = out / 'browser/chrome/icons/default'
        icondir.mkdir(exist_ok=True,parents=True)
        for name in ('default','main-window','navigator:browser'.replace(':','-'),'commonDialog','viewSource',
                     'places','aboutDialog','BrowserPreferences','privatebrowsing','downloadManager'):
            shutil.copyfile(ROOT/'assets/vesper.ico',icondir/(name+'.ico'))
    else:
        icondir = out / 'browser/chrome/icons/default'
        icondir.mkdir(exist_ok=True,parents=True)
        for size in (16,32,48,64,128):
            shutil.copyfile(ROOT/f'assets/icons/vesper{size}.png',icondir/f'default{size}.png')


def stage(src, out, win, links=False, update=False, browser_only=False):
    if not update:
        if out.exists() and any(out.iterdir()):
            raise RuntimeError(f'{out} must be empty')
        copy_files(src,out,win,links)
    if not (out / 'browser/application.ini').is_file() or src.resolve() == out.resolve():
        raise ValueError('Missing application data or conflicting directories')
    records = {}
    if not browser_only:
        records['omni.ja'] = fork.patch(src/'omni.ja',out/'omni.ja',fork.toolkit)
    records['browser/omni.ja'] = fork.patch(src/'browser/omni.ja',out/'browser/omni.ja',fork.browser)
    return records


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source',type=Path)
    p.add_argument('output',type=Path)
    p.add_argument('--dev-links',action='store_true')
    p.add_argument('--update',action='store_true')
    p.add_argument('--browser-only',action='store_true')
    args = p.parse_args()
    stage(args.source,args.output,(args.source/'firefox.exe').exists(),links=args.dev_links,
          update=args.update,browser_only=args.browser_only)
