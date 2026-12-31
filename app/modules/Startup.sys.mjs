// Window policy at the two points that can create a second browser at launch.
// The caller supplies Gecko's window tracker. No timers, disk I/O or polling.
function focusWindow(win) {
  if (!win || win.closed || win.isClosing) return;
  if (win.windowState === win.STATE_MINIMIZED) win.restore();
  win.focus();
}

export function desktopActivation() {
  let initialSeen = false;
  let opening = 0;
  return {
    handle(cmd, initial, tracker, blank) {
      // Consume the launcher's marker for both local and remote starts.
      // Windows can also invoke a pinned engine shortcut without that flag.
      cmd.handleFlag("vesper-activate", false);
      if (initial) {
        initialSeen = true;
        return false;
      }
      if (cmd.preventDefault || (cmd.length !== 0 &&
          !(cmd.length === 1 && cmd.findFlag("os-restarted", false) === 0))) {
        return false;
      }
      const normal = tracker.getTopWindow({private:false, allowFromInactiveWorkspace:true});
      const pending = normal ? null : tracker.getPendingWindow({private:false});
      // While getFirstWindowArgs spins Gecko's event loop, even the pending
      // window can be absent. The initial caller owns that first window.
      if (!normal && !pending && !opening && initialSeen && !blank()) return false;
      cmd.preventDefault = true;
      if (normal) focusWindow(normal);
      else if (pending) pending.then(focusWindow).catch(console.error);
      return true;
    },
    open(create) {
      ++opening;
      try { return create(); } finally { --opening; }
    }
  };
}

function ordinary(win) {
  return win && !win.isPrivate && !win.isPopup && !win.isTaskbarTab &&
    !win.isAIWindow && !win.isMiniWindow && Array.isArray(win.tabs);
}

// Only discard a *whole* redundant Home window. A tab with Back history,
// typed input, a pinned state, group, container or extension data is real.
function emptyHome(win) {
  if (win.tabs.length !== 1) return false;
  const tab = win.tabs[0];
  return tab.entries?.length === 1 &&
    ["about:blank","about:home","about:newtab"].includes(tab.entries[0].url) &&
    !tab.pinned && !tab.hidden && !tab.userContextId && !tab.groupId &&
    !tab.splitViewId && !tab.userTypedValue && !tab.formdata && !tab.extData &&
    !tab.storage && !tab.searchMode && !Object.keys(tab.attributes ?? {}).length;
}

// Operate on the startup copy only, before Gecko opens secondary HWNDs.
// Retain the complete tab objects (history, form state, cookies, identities),
// the selected tab, groups, split views, and recently closed tabs. Never run
// for explicit Restore Previous Session, Ctrl+N, or during a live session.
export function startupWindows(state, keepLayout = false) {
  const wins = state?.windows;
  if (keepLayout || !Array.isArray(wins) || wins.length < 2) return state;
  const normal = wins.filter(ordinary);
  if (normal.length < 2) return state;
  const selected = wins[(state.selectedWindow || 1) - 1];
  const useful = normal.filter(w => w.tabs.length && !emptyHome(w));
  const sources = useful.length ? useful : normal.filter(w => w.tabs.length);
  const primary = sources.includes(selected) ? selected : sources[0] ?? normal[0];
  const retained = useful.length ? useful : [primary];
  const base = {...primary};
  const selectedTab = primary.tabs[(primary.selected || 1) - 1] ?? primary.tabs[0];
  const all = retained.flatMap(w => w.tabs);
  base.tabs = [...all.filter(t => t.pinned), ...all.filter(t => !t.pinned)];
  base.selected = Math.max(1, base.tabs.indexOf(selectedTab) + 1);
  if (base.sizemode === "minimized") base.sizemode = "normal";
  for (const key of ["groups", "splitViews", "closedGroups", "_closedTabs"]) {
    base[key] = normal.flatMap(w => w[key] ?? []);
  }
  base._closedTabs.sort((a,b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
  // Keep the other windows' extension values when they do not conflict.
  if (normal.some(w => w.extData)) {
    base.extData = Object.assign(Object.create(null), ...normal.map(w => w.extData), primary.extData);
  }
  const windows = [base, ...wins.filter(w => !ordinary(w))];
  return {...state, windows, selectedWindow:Math.max(1, windows.indexOf(selected)+1)};
}
