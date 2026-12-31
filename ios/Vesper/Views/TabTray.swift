import SwiftUI

struct TabTray: View {
    @Environment(Browser.self) private var browser
    @Environment(\.vesperStill) private var still
    @State private var confirming = false
    @Namespace private var outline

    var body: some View {
        @Bindable var state = browser
        let tabs = browser.tabs.filter {
            browser.tabFilter.isEmpty || $0.label.localizedCaseInsensitiveContains(browser.tabFilter)
                || $0.domain.localizedCaseInsensitiveContains(browser.tabFilter)
        }
        let privacy = Binding(get: { browser.isPrivate }, set: { browser.setPrivate($0) })
        return VStack(spacing: 0) {
            Picker("Tab type", selection: privacy) {
                Text("Tabs").tag(false).accessibilityIdentifier("regular-mode")
                Text("Private").tag(true).accessibilityIdentifier("private-mode")
            }
            .pickerStyle(.segmented).padding(.horizontal, 18).padding(.top, 5)
            if browser.tabs.count > 4 || !browser.tabFilter.isEmpty {
                HStack(spacing: 9) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("Search tabs", text: $state.tabFilter)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                    if !browser.tabFilter.isEmpty {
                        Button { browser.tabFilter = "" } label: { Image(systemName: "xmark.circle.fill") }
                            .accessibilityLabel("Clear")
                    }
                }
                .font(.subheadline)
                .padding(.horizontal, 14).frame(minHeight: 40)
                .background(.primary.opacity(0.06), in: Capsule())
                .padding(.horizontal, 18).padding(.top, 12)
            }
            ScrollViewReader { reader in
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 142, maximum: 260), spacing: 13)], spacing: 14) {
                        ForEach(tabs) { tab in
                            TabTile(tab: tab, active: browser.current === tab, outline: outline)
                                .id(tab.id)
                                .transition(still ? .identity : .opacity.combined(with: .scale(scale: 0.9)))
                        }
                    }
                    .animation(still ? nil : .vesper, value: tabs.map(\.id))
                    .padding(18)
                }
                .overlay {
                    if tabs.isEmpty { ContentUnavailableView.search(text: browser.tabFilter) }
                }
                .onChange(of: browser.isPrivate, initial: true) { _, _ in
                    reader.scrollTo(browser.current.id, anchor: .center)
                }
                .scrollDismissesKeyboard(.immediately)
            }
            HStack {
                Menu {
                    if !browser.isPrivate && !browser.recentlyClosed.isEmpty {
                        Button("Reopen Closed Tab", systemImage: "arrow.uturn.backward", action: browser.reopen)
                    }
                    Button("Close All Tabs", systemImage: "xmark.square", role: .destructive) { confirming = true }
                } label: {
                    Image(systemName: "ellipsis").font(.title3).frame(width: 46, height: 46).frost(Circle())
                }
                .accessibilityLabel("Tab options").accessibilityIdentifier("tab-options")
                Spacer()
                Button { browser.newTab() } label: {
                    Label(browser.isPrivate ? "New Private Tab" : "New Tab", systemImage: "plus")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 20).frame(minHeight: 48)
                        .background(browser.theme.accent, in: Capsule())
                        .foregroundStyle(browser.theme.surface)
                }
                .accessibilityIdentifier("tray-new")
                Spacer()
                Text("\(browser.tabs.count)").font(.headline).monospacedDigit()
                    .contentTransition(.numericText()).frame(minWidth: 46)
                    .accessibilityLabel("\(browser.tabs.count) tabs")
            }
            .padding(.horizontal, 18).padding(.bottom, 8).padding(.top, 6)
        }
        .navigationTitle(browser.isPrivate ? "Private tabs" : "Open tabs")
        .confirmationDialog(browser.isPrivate ? "Close all private tabs and clear their website data?" : "Close all regular tabs?",
                            isPresented: $confirming, titleVisibility: .visible) {
            Button("Close All Tabs", role: .destructive) { browser.closeAll(privateMode: browser.isPrivate) }
            Button("Cancel", role: .cancel) {}
        }
    }
}

private struct TabTile: View {
    let tab: BrowserTab
    let active: Bool
    let outline: Namespace.ID
    @Environment(Browser.self) private var browser
    @Environment(\.vesperStill) private var still
    private let shape = RoundedRectangle(cornerRadius: 19, style: .continuous)

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Button { browser.select(tab) } label: {
                    HStack(spacing: 7) {
                        if tab.pinned {
                            Image(systemName: "pin.fill").font(.footnote)
                        } else if tab.isHome {
                            Mark(size: 16).padding(2).background(Color(rgb: 0x263834), in: Circle())
                        } else {
                            LinkIcon(link: tab.link, size: 17)
                        }
                        Text(tab.label).font(.footnote.weight(.medium)).lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.leading, 12).frame(height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                SymbolButton("xmark", "Close " + tab.label, font: .caption.weight(.semibold)) { browser.close(tab) }
                    .accessibilityIdentifier("close-tab")
            }
            Button { browser.select(tab) } label: {
                Color.clear.aspectRatio(1.13, contentMode: .fit)
                    .overlay {
                        if tab.isHome {
                            Backdrop(theme: browser.theme, shade: browser.library.shade, preview: true)
                                .overlay { Mark(size: 30).shadow(radius: 3) }
                        } else if let preview = tab.preview {
                            GeometryReader { geo in
                                Image(uiImage: preview).resizable().scaledToFill()
                                    .frame(width: geo.size.width, height: geo.size.height, alignment: .top)
                                    .clipped()
                            }
                        } else {
                            VStack(spacing: 9) {
                                LinkIcon(link: tab.link, size: 30)
                                Text(tab.domain).font(.caption).lineLimit(1).truncationMode(.middle)
                            }
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(.primary.opacity(0.06))
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 13))
                    .padding([.horizontal, .bottom], 6)
                    .contentShape(Rectangle())
            }
            .buttonStyle(Press())
            .accessibilityLabel(tab.label)
            .accessibilityIdentifier("select-tab")
        }
        .background(.primary.opacity(active ? 0.11 : 0.055), in: shape)
        .overlay {
            if active {
                shape.strokeBorder(browser.theme.accent, lineWidth: 2)
                    .matchedGeometryEffect(id: "tabOutline", in: outline)
                    .allowsHitTesting(false)
            }
        }
        .contextMenu {
            Button(tab.pinned ? "Unpin Tab" : "Pin Tab", systemImage: tab.pinned ? "pin.slash" : "pin") { browser.pin(tab) }
            if let url = tab.url {
                ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
                Button("Duplicate", systemImage: "plus.square.on.square") { browser.newTab(url: url) }
            }
            Button("Close Tab", systemImage: "xmark", role: .destructive) { browser.close(tab) }
        }
    }
}
