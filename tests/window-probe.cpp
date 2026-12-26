// Read-only Win32 geometry and icon diagnostics for Vesper windows.
#define UNICODE
#include <windows.h>
#include <cstdio>
#include <initializer_list>
#include <cwchar>
BOOL CALLBACK each(HWND h, LPARAM l) {
 if(!IsWindowVisible(h))return TRUE;
 wchar_t name[180]{},c[96]{}; GetClassNameW(h,c,95);GetWindowTextW(h,name,179);
 if(!wcsstr(name,L"Vesper")) return TRUE;
 RECT r,client;GetWindowRect(h,&r);GetClientRect(h,&client);POINT pt{};ClientToScreen(h,&pt);
 auto st=GetWindowLongW(h,GWL_STYLE);auto ex=GetWindowLongW(h,GWL_EXSTYLE);
 wprintf(L"%ls [%ls] hwnd=%lld style=%08lx ex=%08lx win=%ld,%ld %ldx%ld inner=%ld,%ld %ldx%ld big=%lld small=%lld\n",name,c,(long long)h,st,ex,r.left,r.top,r.right-r.left,r.bottom-r.top,pt.x,pt.y,client.right,client.bottom,(long long)SendMessageW(h,WM_GETICON,ICON_BIG,0),(long long)SendMessageW(h,WM_GETICON,ICON_SMALL,0));
 for(int i:{0,1,3,4,5,7,9,13,16,24}) {
   auto hit=[&](int x,int y){return (int)SendMessageW(h,WM_NCHITTEST,0,MAKELPARAM(x,y));};
   printf("%d: t%d l%d r%d b%d br%d   ",i,hit(r.right-180,r.top+i),hit(r.left+i,r.top+200),hit(r.right-i-1,r.top+200),hit(r.left+300,r.bottom-i-1),hit(r.right-i-1,r.bottom-i-1));if(i==5)puts("");
 }
 puts("");return TRUE;
}
int main(){EnumWindows(each,0);return 0;}
