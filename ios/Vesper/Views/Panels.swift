import SwiftUI
import QuickLook

struct PanelView: View {
    let panel: Panel
    @Environment(Browser.self) private var browser
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                switch panel {
                case .tabs: TabTray()
                case .settings: SettingsView()
                case .library: LibraryView()
                case .shortcut: EditLink(original: browser.editing, shortcut: true)
                case .bookmark: EditLink(original: browser.editing, shortcut: false)
                case .downloads: DownloadsView()
                case .connection: ConnectionView(tab: browser.current)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if panel != .shortcut && panel != .bookmark {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                            .disabled(browser.clearing)
                            .accessibilityIdentifier("panel-done")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(browser.theme.surface.opacity(0.75).ignoresSafeArea())
        }
        .presentationDetents(panel == .connection ? [.medium,.large] : [.large])
        .interactiveDismissDisabled(browser.clearing)
        .onDisappear { browser.editing = nil }
    }
}

private struct ConnectionView: View {
    let tab: BrowserTab
    var body: some View {
        ScrollView {
            VStack(spacing: 17) {
                Image(systemName: tab.secure ? "lock.shield.fill" : "exclamationmark.triangle")
                    .font(.largeTitle).foregroundStyle(tab.secure ? Color.accentColor : .orange)
                Text(tab.domain).font(.title2.weight(.medium)).multilineTextAlignment(.center)
                    .textSelection(.enabled)
                Text(tab.secure ? "Connection is secure" : (tab.isLoading ? "Connecting…" : "Connection not verified"))
                    .font(.headline)
                Text(tab.secure
                     ? "Your connection to this site is encrypted. Check the address before entering personal information."
                     : "Avoid entering passwords or payment details until the connection is secure.")
                    .multilineTextAlignment(.center).font(.subheadline).foregroundStyle(.secondary)
                if let url = tab.url {
                    Text(url.absoluteString).font(.footnote).textSelection(.enabled)
                        .padding().frame(maxWidth: .infinity, alignment: .leading)
                        .background(.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))
                }
            }
            .frame(maxWidth: 470).padding(.horizontal, 22).padding(.bottom)
        }
        .navigationTitle("Site information")
    }
}

private enum LibraryMode: String, CaseIterable, Identifiable {
    case bookmarks = "Bookmarks", history = "History"
    var id: String { rawValue }
}

private struct LibraryView: View {
    @Environment(Browser.self) private var browser
    @State private var mode: LibraryMode = .bookmarks
    @State private var search = ""
    @State private var clear = false

    var body: some View {
        let saved = mode == .bookmarks
        let results = (saved ? browser.library.bookmarks : browser.library.history).filter { $0.matches(search) }
        return VStack(spacing: 0) {
            if !browser.isPrivate {
                Picker("Collection", selection: $mode) {
                    ForEach(LibraryMode.allCases) { mode in Text(mode.rawValue).tag(mode) }
                }
                .pickerStyle(.segmented).padding(.horizontal, 18).padding(.bottom, 7)
            }
            List {
                ForEach(results) { link in
                    Button { browser.go(link.url) } label: {
                        LinkRow(link: link, detail: saved ? nil :
                                Address.domain(link.url) + " · " + link.date.formatted(date: .abbreviated, time: .shortened))
                            .padding(.vertical, 3)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button("Open in New Tab", systemImage: "plus.square") { browser.newTab(url: link.url) }
                        if !browser.isPrivate {
                            Button("Open Privately", systemImage: "lock") { browser.newTab(url: link.url, privateMode: true) }
                        }
                        if saved {
                            Button("Edit Bookmark", systemImage: "pencil") { browser.edit(link, shortcut: false) }
                        }
                        ShareLink(item: link.url) { Label("Share", systemImage: "square.and.arrow.up") }
                        Button("Remove", systemImage: "trash", role: .destructive) { remove(link) }
                    }
                    .swipeActions {
                        Button("Delete", role: .destructive) { remove(link) }
                        if saved {
                            Button("Edit") { browser.edit(link, shortcut: false) }.tint(.teal)
                        }
                    }
                }
            }
            .listStyle(.plain)
            .overlay {
                if results.isEmpty {
                    if !search.isEmpty {
                        ContentUnavailableView.search(text: search)
                    } else {
                        ContentUnavailableView(saved ? "No bookmarks" : "No history",
                            systemImage: saved ? "bookmark" : "clock",
                            description: Text(saved ? "Choose Add Bookmark in the page menu to save a site."
                                               : "Visited websites appear here when history is on."))
                    }
                }
            }
            if saved {
                Button { browser.edit(nil, shortcut: false) } label: {
                    Label("New Bookmark", systemImage: "plus")
                        .padding(.vertical, 12).padding(.horizontal, 18).frost(Capsule())
                }
                .padding(.bottom, 10).accessibilityIdentifier("add-bookmark")
            } else if !browser.library.history.isEmpty {
                Button("Clear History", role: .destructive) { clear = true }.padding()
            }
        }
        .navigationTitle(browser.isPrivate ? "Bookmarks" : "Library")
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
        .confirmationDialog("Clear visit history and recently closed tabs?", isPresented: $clear, titleVisibility: .visible) {
            Button("Clear History", role: .destructive, action: browser.clearHistory)
        }
    }

    private func remove(_ link: Link) {
        if mode == .bookmarks { browser.library.bookmarks.removeAll { $0.id == link.id } }
        else { browser.library.history.removeAll { $0.id == link.id } }
        browser.changed()
    }
}

private struct EditLink: View {
    @Environment(Browser.self) private var browser
    @Environment(\.dismiss) private var dismiss
    let original: Link?
    let shortcut: Bool
    @State private var name: String
    @State private var address: String

    init(original: Link?, shortcut: Bool) {
        self.original = original
        self.shortcut = shortcut
        _name = State(initialValue: original?.title ?? "")
        _address = State(initialValue: original?.url.absoluteString ?? "")
    }

    private var valid: URL? {
        guard let url = Address.website(address), Address.storable(url) else { return nil }
        return url
    }

    var body: some View {
        Form {
            Section {
                TextField("Name", text: $name)
                    .accessibilityIdentifier("link-name")
                TextField("Website address", text: $address)
                    .textInputAutocapitalization(.never).keyboardType(.URL).autocorrectionDisabled()
                    .accessibilityIdentifier("link-address")
            } footer: {
                if valid == nil && !address.isEmpty {
                    Text("Use a website address without a password or sign-in code.")
                } else if browser.isPrivate {
                    Text("An item you save will be available outside private browsing.")
                }
            }
        }
        .navigationTitle(shortcut ? "Shortcut" : "Bookmark")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") {
                    guard let url = valid else { return }
                    let link = Link(id: original?.id ?? UUID(), title: name, url: url)
                    browser.library.put(link, inShortcuts: shortcut)
                    browser.changed()
                    if !browser.isPrivate {
                        CrashAtlasLocalRecorder.shared.record(.storage, shortcut ? .shortcutSaved : .bookmarkSaved)
                    }
                    dismiss()
                }
                .disabled(valid == nil)
                .accessibilityIdentifier("link-save")
            }
        }
    }
}

private struct DownloadsView: View {
    @Environment(Browser.self) private var browser
    @State private var preview: URL?
    @State private var deleting: SavedFile?
    private var transfers: Transfers { browser.transfers }

    var body: some View {
        List {
            if !transfers.active.isEmpty {
                Section("In progress") {
                    ForEach(transfers.active) { item in
                        HStack(spacing: 16) {
                            VStack(alignment: .leading, spacing: 7) {
                                Text(item.name).lineLimit(1).truncationMode(.middle)
                                ProgressView(value: item.fraction)
                                Text(ByteCountFormatter.string(fromByteCount: item.bytes, countStyle: .file))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            SymbolButton("xmark.circle", "Cancel download") { transfers.cancel(item) }
                        }
                    }
                }
            }
            if !transfers.saved.isEmpty {
                Section {
                    ForEach(transfers.saved) { file in
                        HStack(spacing: 12) {
                            Button { preview = file.url } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: "doc").font(.title3).foregroundStyle(browser.theme.accent)
                                    VStack(alignment: .leading, spacing: 5) {
                                        Text(file.url.lastPathComponent).lineLimit(1).truncationMode(.middle)
                                        Text(ByteCountFormatter.string(fromByteCount: file.size, countStyle: .file)
                                             + " · " + file.date.formatted(date: .abbreviated, time: .omitted))
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                }.contentShape(Rectangle())
                            }.buttonStyle(.plain)
                            ShareLink(item: file.url) { Image(systemName: "square.and.arrow.up") }
                                .buttonStyle(.borderless)
                        }
                        .padding(.vertical, 5)
                        .swipeActions {
                            Button("Delete", role: .destructive) { deleting = file }
                        }
                    }
                } header: {
                    Text("Saved files")
                } footer: { Text("Also available in Files under Vesper → Downloads.") }
            }
        }
        .overlay {
            if transfers.active.isEmpty && transfers.saved.isEmpty {
                ContentUnavailableView("No downloads", systemImage: "arrow.down.circle",
                                       description: Text("Files you save in Vesper will appear here."))
            }
        }
        .refreshable { transfers.refresh() }
        .navigationTitle("Downloads")
        .quickLookPreview($preview)
        .confirmationDialog("Delete this file from Vesper and Files?", isPresented: Binding(
            get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
            titleVisibility: .visible, presenting: deleting) { file in
                Button("Delete File", role: .destructive) { transfers.remove(file) }
            }
    }
}
