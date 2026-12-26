/* The native panel remains the owner of all unpinned widgets, permissions,
 * notices, private window filtering and blocklist actions. Pinned actions keep
 * their real toolbar nodes as popup anchors; these are short-lived shortcuts. */
var VesperExtensions = Object.freeze({
  show(panelview, policies, owner) {
    const pinned = panelview.querySelector("#vesper-pinned-extensions");
    pinned.replaceChildren();
    const add = panelview.querySelector("#vesper-extension-add");
    if (!add.hasAttribute("vesper-ready")) {
      add.setAttribute("vesper-ready","true");
      add.addEventListener("command",event=>{
        if (!event.isTrusted) return;
        PanelMultiView.hidePopup(owner.panel);
        switchToTabHavingURI("about:preferences#vesper-extensions",true,{
          triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()
        });
      });
    }
    const tab = gBrowser.selectedTab;
    const element = (name, cls) => {
      const node = document.createXULElement(name);
      node.className = cls;
      return node;
    };
    for (const policy of policies) {
      if (owner.hasExtensionsInPanel([policy])) continue;
      const action = owner.browserActionFor(policy);
      const widget = action?.widget;
      const node = widget?.forWindow(window)?.node;
      const original = node?.querySelector(".webextension-browser-action");
      if (!original) continue;
      const row = element("hbox","vesper-ext-row");
      const run = element("toolbarbutton","vesper-ext-run subviewbutton");
      run.setAttribute("label",policy.name);
      run.setAttribute("tooltiptext",original.getAttribute("tooltiptext") || policy.name);
      run.setAttribute("crop","end");
      run.disabled = original.disabled;
      const image = original.querySelector(".toolbarbutton-icon");
      if (image) {
        const icon = getComputedStyle(image).listStyleImage;
        if (icon && icon !== "none") run.style.listStyleImage = icon;
      }
      const unpin = element("toolbarbutton","vesper-ext-unpin subviewbutton");
      const label = "Unpin " + policy.name + " from toolbar";
      unpin.setAttribute("tooltiptext",label);
      unpin.setAttribute("aria-label",label);
      unpin.setAttribute("label",label);
      unpin.setAttribute("aria-pressed","true");
      const allowed = event => event.isTrusted && !!policy.active &&
        policy.canAccessWindow(window) && gBrowser.selectedTab === tab &&
        owner.browserActionFor(policy) === action && node.isConnected;
      run.addEventListener("command",event=>{
        if (!allowed(event) || original.disabled) return;
        PanelMultiView.hidePopup(owner.panel);
        action.triggerAction(window);
      });
      unpin.addEventListener("command",event=>{
        if (!allowed(event)) return;
        PanelMultiView.hidePopup(owner.panel);
        owner.pinToToolbar(widget.id,false);
      });
      row.append(run,unpin);
      pinned.appendChild(row);
    }
    pinned.hidden = !pinned.childElementCount;
    return !pinned.hidden;
  },
  empty(box, reason, description) {
    const heading=box.querySelector("h2"), detail=box.querySelector("description");
    if (reason?.includes("private-browsing")) {
      heading.textContent="No extensions in this private window";
      detail.textContent=description?.includes("enable")
        ? "Choose which extensions can run in private windows in Manage extensions."
        : "Your extensions aren’t available in private windows.";
    } else if (reason?.includes("not-enabled")) {
      heading.textContent="No active extensions";
      detail.textContent="Open Manage extensions to review your installed extensions.";
    } else {
      heading.textContent="No extensions yet";
      detail.textContent="Select Add to find extensions for Vesper.";
    }
  },
  hide(view) {
    view.querySelector("#vesper-pinned-extensions")?.replaceChildren();
  }
});
