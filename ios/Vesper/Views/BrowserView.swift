import SwiftUI
import WebKit

private struct Website: UIViewRepresentable {
    let page: WKWebView
    func makeUIView(context: Context) -> WKWebView { page }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

struct BrowserView: View {
    @Environment(Browser.self) private var browser
    @Environment(\.vesperStill) private var still
    @Environment(\.horizontalSizeClass) private var width
    @Namespace private var field

    var body: some View {
        let tab = browser.current
        ZStack {
            if tab.isHome {
                Backdrop(theme: browser.theme, shade: browser.library.shade)
                    .ignoresSafeArea().id(browser.theme).transition(.opacity)
            }
            VStack(spacing: 0) {
                if width == .regular { DesktopTabs() }
                ZStack {
                    if tab.isHome {
                        HomeView(field: field, isSource: !browser.addressOpen)
                            .transition(still ? .identity : .opacity.combined(with: .scale(scale: 0.98)))
                    } else if let problem = tab.failure {
                        failure(problem, tab: tab)
                    } else if let page = tab.webView {
                        Website(page: page)
                            .id(ObjectIdentifier(page))
                            .transition(.identity)
                            .background(Color(uiColor: .systemBackground))
                    } else {
                        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                if !browser.addressOpen {
                    if browser.finding, let page = tab.webView {
                        FindBar(page: page)
                    } else {
                        BrowserControls(tab: tab, field: field)
                    }
                }
            }
            .ignoresSafeArea(.keyboard, edges: .bottom)
            .allowsHitTesting(!browser.addressOpen)
            .accessibilityHidden(browser.addressOpen)

            if browser.addressOpen {
                AddressView(field: field)
                    .transition(.opacity)
                    .zIndex(1)
            }
        }
        .animation(still ? nil : .settle, value: tab.isHome)
        .animation(still ? nil : .settle, value: browser.isPrivate)
        .animation(still ? nil : .vesper, value: browser.addressOpen)
        .animation(still ? nil : .vesper, value: browser.finding)
        .onChange(of: browser.isPrivate) { _, _ in browser.notice = nil }
        .sensoryFeedback(.selection, trigger: browser.isPrivate)
    }

    private func failure(_ problem: PageFailure, tab: BrowserTab) -> some View {
        ContentUnavailableView {
            Label(problem.description, systemImage: problem == .certificate ? "lock.trianglebadge.exclamationmark" : "globe")
        } description: {
            Text(problem.detail)
        } actions: {
            Button("Try Again", action: tab.reload).buttonStyle(.bordered)
            Button("Go Home", action: browser.home).buttonStyle(.plain)
        }
    }
}

private struct DesktopTabs: View {
    @Environment(Browser.self) private var browser
    @Environment(\.vesperStill) private var still
    @Namespace private var selection

    var body: some View {
        HStack(spacing: 3) {
            ScrollViewReader { reader in
                ScrollView(.horizontal) {
                    HStack(spacing: 5) {
                        ForEach(browser.tabs) { tab in
                            let active = browser.current === tab
                            HStack(spacing: 1) {
                                Button { browser.select(tab) } label: {
                                    HStack(spacing: 8) {
                                        if tab.isHome {
                                            Mark(size: 17).padding(2).background(Color(rgb: 0x253735), in: Circle())
                                        } else {
                                            LinkIcon(link: tab.link, size: 17)
                                        }
                                        if !tab.pinned { Text(tab.label).font(.footnote.weight(.medium)).lineLimit(1) }
                                        Spacer(minLength: 0)
                                    }
                                    .padding(.leading, 10)
                                    .frame(width: tab.pinned ? 40 : 146, height: 40)
                                    .contentShape(Rectangle())
                                }
                                .accessibilityLabel(tab.label)
                                if !tab.pinned {
                                    Button { browser.close(tab) } label: {
                                        Image(systemName: "xmark").font(.caption2.weight(.medium))
                                            .frame(width: 35, height: 38).contentShape(Rectangle())
                                    }.accessibilityLabel("Close " + tab.label)
                                }
                            }
                            .buttonStyle(Press())
                            .background {
                                if active {
                                    RoundedRectangle(cornerRadius: 13).fill(.primary.opacity(0.13))
                                        .matchedGeometryEffect(id: "selection", in: selection)
                                }
                            }
                            .contextMenu {
                                Button(tab.pinned ? "Unpin Tab" : "Pin Tab", systemImage: tab.pinned ? "pin.slash" : "pin") {
                                    browser.pin(tab)
                                }
                                Button("Close Tab", systemImage: "xmark", role: .destructive) { browser.close(tab) }
                            }
                            .id(tab.id)
                            .transition(still ? .identity : .opacity.combined(with: .scale(scale: 0.92)))
                        }
                    }
                    .animation(still ? nil : .vesper, value: browser.tabs.map(\.id))
                    .animation(still ? nil : .vesper, value: browser.current.id)
                }
                .scrollIndicators(.hidden)
                .onChange(of: browser.current.id, initial: true) { _, id in
                    withAnimation(still ? nil : .settle) { reader.scrollTo(id) }
                }
            }
            SymbolButton("plus", "New tab") { browser.newTab() }
        }
        .padding(.horizontal, 10).padding(.vertical, 3)
        .background(.regularMaterial)
    }
}

private struct BrowserControls: View {
    let tab: BrowserTab
    let field: Namespace.ID
    @Environment(Browser.self) private var browser
    @Environment(\.verticalSizeClass) private var height
    @Environment(\.vesperStill) private var still

    var body: some View {
        VStack(spacing: 0) {
            if tab.isHome {
                homeToolbar
                    .frame(maxWidth: 280)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .frost(Capsule(), strong: true)
                    .padding(.bottom, height == .compact ? 4 : 10)
            } else if height == .compact {
                HStack(spacing: 4) {
                    navigation
                    address
                    actions
                }
                .padding(.horizontal, 8).padding(.vertical, 5)
            } else {
                address.padding(.top, 8).padding(.horizontal, 13)
                HStack(spacing: 0) {
                    navigation
                    Spacer()
                    actions
                }
                .padding(.horizontal, 16).frame(maxWidth: 510)
                .padding(.vertical, 3)
            }
        }
        .frame(maxWidth: .infinity)
        .background {
            if !tab.isHome {
                browser.theme.surface.ignoresSafeArea(edges: .bottom)
                    .overlay(alignment: .top) { Divider() }
            }
        }
    }

    private var homeToolbar: some View {
        HStack(spacing: 0) {
            SymbolButton("book", "Bookmarks and history") { browser.present(.library) }
                .accessibilityIdentifier("open-library")
            Spacer()
            SymbolButton("plus", "New tab") { browser.newTab() }
                .contextMenu { newTabMenu }
                .accessibilityIdentifier("new-tab")
            Spacer()
            tabCount
            Spacer()
            menu
        }
    }

    private var navigation: some View {
        HStack(spacing: 0) {
            SymbolButton("chevron.backward", "Back", action: tab.goBack)
                .accessibilityIdentifier("previous")
            if height != .compact { Spacer() }
            SymbolButton("chevron.forward", "Forward") { tab.webView?.goForward() }
                .disabled(!tab.canGoForward)
                .accessibilityIdentifier("next")
        }
        .frame(maxWidth: height == .compact ? 88 : nil)
    }

    private var actions: some View {
        HStack(spacing: 0) {
            SymbolButton("plus", "New tab") { browser.newTab() }
                .contextMenu { newTabMenu }
                .accessibilityIdentifier("new-tab")
            if height != .compact { Spacer() }
            tabCount
            if height != .compact { Spacer() }
            menu
        }
        .frame(maxWidth: height == .compact ? 132 : nil)
    }

    private var address: some View {
        HStack(spacing: 2) {
            SymbolButton(tab.secure ? "lock" : (tab.isLoading ? "globe" : "exclamationmark.triangle"),
                         "Site information", font: .subheadline.weight(.medium)) {
                browser.present(.connection)
            }
            .foregroundStyle(tab.secure || tab.isLoading ? Color.secondary : .orange)
            .accessibilityIdentifier("site-information")
            Button(action: browser.startSearch) {
                HStack(spacing: 6) {
                    if browser.isPrivate { Image(systemName: "lock.shield.fill").font(.caption) }
                    Text(tab.domain).font(.subheadline.weight(.medium))
                        .truncationMode(.middle).lineLimit(1)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(Press())
            .accessibilityIdentifier("page-domain")
            SymbolButton(tab.isLoading ? "xmark" : "arrow.clockwise",
                         tab.isLoading ? "Stop" : "Reload", font: .callout.weight(.medium)) {
                if tab.isLoading { tab.stop() } else { tab.reload() }
            }
            .accessibilityIdentifier("reload")
        }
        .padding(.horizontal, 3)
        .background(.primary.opacity(0.085))
        .overlay(alignment: .bottomLeading) {
            LoadingLine(value: tab.progress, loading: tab.isLoading, serial: tab.loadNumber)
                .id(tab.id)
        }
        .clipShape(Capsule())
        .matchedGeometryEffect(id: "field", in: field)
        .gesture(
            DragGesture(minimumDistance: 28).onEnded { value in
                let motion = value.translation
                guard abs(motion.width) > max(45, abs(motion.height) * 2),
                      let index = browser.tabs.firstIndex(where: { $0 === tab }) else { return }
                let destination = index + (motion.width < 0 ? 1 : -1)
                if browser.tabs.indices.contains(destination) { browser.select(browser.tabs[destination]) }
            }
        )
    }

    private var tabCount: some View {
        Button { browser.present(.tabs) } label: {
            ZStack {
                RoundedRectangle(cornerRadius: 6.5, style: .continuous).stroke(lineWidth: 1.65)
                    .frame(width: 22, height: 22)
                Text(browser.tabs.count > 99 ? "99+" : String(browser.tabs.count))
                    .font(.system(size: 12, weight: .semibold, design: .rounded)).monospacedDigit()
                    .contentTransition(.numericText()).minimumScaleFactor(0.7).frame(width: 18)
            }
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(Press())
        .accessibilityLabel("All tabs")
        .accessibilityValue(String(browser.tabs.count))
        .accessibilityIdentifier("all-tabs")
        .contextMenu {
            newTabMenu
            Button("Close Tab", systemImage: "xmark", role: .destructive) { browser.close(tab) }
        }
    }

    @ViewBuilder private var newTabMenu: some View {
        Button("New Tab", systemImage: "plus") { browser.newTab(privateMode: false) }
        Button("New Private Tab", systemImage: "lock") { browser.newTab(privateMode: true) }
        if !browser.isPrivate && !browser.recentlyClosed.isEmpty {
            Button("Reopen Closed Tab", systemImage: "arrow.uturn.backward", action: browser.reopen)
        }
    }

    private var menu: some View {
        Menu {
            if let url = tab.url {
                Section {
                    ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
                    if Address.storable(url) {
                        let saved = browser.library.bookmarks.contains { $0.url == url }
                        Button(saved ? "Remove Bookmark" : "Add Bookmark",
                               systemImage: saved ? "bookmark.slash" : "bookmark", action: browser.toggleBookmark)
                        if let link = tab.link, browser.library.shortcuts.count < Library.shortcutLimit {
                            Button("Add to Shortcuts", systemImage: "plus.square") { browser.edit(link, shortcut: true) }
                        }
                    }
                    Button("Find on Page", systemImage: "magnifyingglass") {
                        browser.finding = true
                        if !tab.isPrivate { CrashAtlasLocalRecorder.shared.record(.ui, .findOpened) }
                    }.disabled(tab.webView == nil || tab.failure != nil)
                    Button(tab.desktop ? "Request Mobile Site" : "Request Desktop Site",
                           systemImage: tab.desktop ? "iphone" : "desktopcomputer", action: tab.toggleDesktop)
                    Button("Home", systemImage: "house", action: browser.home)
                }
            }
            Section {
                Button("Bookmarks and History", systemImage: "book") { browser.present(.library) }
                Button("Downloads", systemImage: "arrow.down.circle") { browser.present(.downloads) }
                Button("Settings", systemImage: "gearshape") { browser.present(.settings) }
            }
            Section { newTabMenu }
        } label: {
            Image(systemName: "ellipsis").font(.system(size: 19, weight: .semibold))
                .frame(width: 44, height: 44).contentShape(Rectangle())
                .overlay(alignment: .topTrailing) {
                    if !browser.transfers.active.isEmpty {
                        Circle().fill(browser.theme.accent).frame(width: 7, height: 7).padding(6)
                    }
                }
        }
        .foregroundStyle(.primary)
        .accessibilityLabel("Menu")
        .accessibilityIdentifier("menu")
    }
}

private struct LoadingLine: View {
    let value: Double
    let loading: Bool
    let serial: Int
    @Environment(\.vesperStill) private var still
    @Environment(Browser.self) private var browser

    var body: some View {
        GeometryReader { proxy in
            Capsule()
                .fill(browser.theme.accent)
                .frame(width: proxy.size.width * (loading ? max(0.09, value) : 1))
                .opacity(loading ? 1 : 0)
                .animation(still ? nil : .easeOut(duration: 0.37), value: value)
                .animation(still ? nil : .easeOut(duration: 0.25), value: loading)
                .id(serial)
        }
        .frame(height: 2)
        .padding(.horizontal, 18)
        .accessibilityHidden(true)
    }
}

private struct FindBar: View {
    let page: WKWebView
    @Environment(Browser.self) private var browser
    @State private var term = ""
    @State private var missing = false
    @FocusState private var focus: Bool

    var body: some View {
        HStack(spacing: 3) {
            TextField("Find on page", text: $term)
                .autocorrectionDisabled().textInputAutocapitalization(.never).focused($focus)
                .onSubmit { find(back: false) }
                .onChange(of: term) { missing = false }
            if missing { Text("No match").font(.caption).foregroundStyle(.secondary) }
            SymbolButton("chevron.up", "Previous match") { find(back: true) }
            SymbolButton("chevron.down", "Next match") { find(back: false) }
            SymbolButton("xmark", "Done") { browser.finding = false }
        }
        .padding(.leading, 16).padding(.trailing, 6).padding(.vertical, 6)
        .background(.regularMaterial)
        .onAppear { focus = true }
        .onDisappear { page.find("", configuration: WKFindConfiguration()) { _ in } }
    }

    private func find(back: Bool) {
        guard !term.isEmpty else { return }
        let options = WKFindConfiguration()
        options.backwards = back
        options.wraps = true
        page.find(term, configuration: options) { missing = !$0.matchFound }
    }
}
