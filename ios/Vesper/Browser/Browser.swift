import Observation
import UIKit
import WebKit

enum Panel: String, Identifiable {
    case tabs, library, settings, downloads, shortcut, bookmark, connection
    var id: String { rawValue }
}

struct Notice: Identifiable {
    let id = UUID()
    let title: String
    let icon: String
}

@MainActor @Observable
final class Browser {
    var library: Library
    private(set) var regular: [BrowserTab]
    private(set) var privateTabs: [BrowserTab] = []
    private(set) var isPrivate = false
    private var regularSelection: UUID
    private var privateSelection: UUID?
    private(set) var recentlyClosed = [TabRecord]()
    @ObservationIgnored private var ephemeralStore: WKWebsiteDataStore?
    @ObservationIgnored private let storage = LibraryStore()
    @ObservationIgnored private var pendingSave: Task<Void, Never>?
    @ObservationIgnored private var pendingNotice: Task<Void, Never>?
    @ObservationIgnored private let log = CrashAtlasLocalRecorder.shared

    let transfers = Transfers()
    var panel: Panel?
    var editing: Link?
    var addressOpen = false
    var finding = false
    var notice: Notice?
    var libraryError = false
    var clearing = false
    var showWelcome = false
    var tabFilter = ""
    var searchDraft = ""
    var tabs: [BrowserTab] { isPrivate ? privateTabs : regular }
    var current: BrowserTab {
        if isPrivate, let selected = privateTabs.first(where: { $0.id == privateSelection }) { return selected }
        return regular.first(where: { $0.id == regularSelection }) ?? regular[0]
    }

    init() {
        var loaded = Library()
        var failed = false
        do {
            loaded = try storage.load()
            CrashAtlasLocalRecorder.shared.record(.storage, .libraryLoaded)
        } catch {
            failed = true
            CrashAtlasLocalRecorder.shared.error(error, operation: .loadLibrary)
        }
        let restored = loaded.session.isEmpty ? [TabRecord()] : loaded.session
        let first = loaded.selection ?? restored[0].id
        let windows = restored.map { BrowserTab(record: $0, isPrivate: false) }
        loaded.session = []
        loaded.selection = nil
        library = loaded
        regular = windows
        regularSelection = first
        libraryError = failed
        showWelcome = !loaded.didWelcome
        for tab in windows { tab.owner = self }
        transfers.browser = self
        if !showWelcome { current.activate() }
    }

    func finishWelcome() {
        library.didWelcome = true
        showWelcome = false
        log.record(.app, .welcomeFinished)
        current.activate()
        saveNow()
    }

    func dataStore(privateMode: Bool) -> WKWebsiteDataStore {
        guard privateMode else { return .default() }
        if let ephemeralStore { return ephemeralStore }
        let store = WKWebsiteDataStore.nonPersistent()
        ephemeralStore = store
        return store
    }

    func changed() {
        pendingSave?.cancel()
        pendingSave = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(260)) } catch { return }
            self?.saveNow()
        }
    }

    func saveNow(flush: Bool = false) {
        pendingSave?.cancel()
        pendingSave = nil
        guard !libraryError else { return }
        var snapshot = library
        snapshot.saveTabs(regular.map(\.record), selection: regularSelection)
        storage.save(snapshot) { [weak self] error in
            CrashAtlasLocalRecorder.shared.error(error, operation: .saveLibrary)
            Task { @MainActor in self?.libraryError = true }
        }
        if flush { storage.flush() }
    }

    func show(_ title: String, icon: String = "checkmark") {
        pendingNotice?.cancel()
        notice = Notice(title: title, icon: icon)
        pendingNotice = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(2.2)) } catch { return }
            self?.notice = nil
        }
    }

    func present(_ item: Panel) {
        addressOpen = false
        finding = false
        if item == .tabs { current.capturePreview(); tabFilter = "" }
        if item == .downloads { transfers.refresh() }
        panel = item
        guard !isPrivate else { return }
        switch item {
        case .library: log.record(.ui, .libraryOpened)
        case .settings: log.record(.ui, .settingsOpened)
        case .tabs: log.record(.ui, .tabsOpened)
        default: break
        }
    }

    func startSearch() {
        finding = false
        searchDraft = current.url?.absoluteString ?? ""
        addressOpen = true
        if !isPrivate { log.record(.ui, .searchOpened) }
    }

    func cancelSearch() {
        addressOpen = false
        searchDraft = ""
    }

    func go(_ destination: URL) {
        guard Address.isWeb(destination), !clearing else { return }
        cancelSearch()
        panel = nil
        finding = false
        current.navigate(destination)
    }

    @discardableResult
    func submit() -> Bool {
        guard let url = Address.resolve(searchDraft, engine: library.engine).url else { return false }
        if !isPrivate { log.record(.ui, .searchSubmitted) }
        go(url)
        return true
    }

    func visitCompleted(_ tab: BrowserTab) {
        guard !tab.isPrivate, regular.contains(where: { $0 === tab }), let link = tab.link else { return }
        library.visited(link, privateMode: false)
        changed()
    }

    func toggleBookmark() {
        guard let link = current.link else { return }
        if library.bookmarks.contains(where: { $0.url == link.url }) {
            library.bookmarks.removeAll { $0.url == link.url }
            show("Bookmark removed", icon: "bookmark.slash")
        } else {
            guard Address.storable(link.url) else { show("Can’t save this address", icon: "lock"); return }
            library.put(link, inShortcuts: false)
            show("Bookmark saved", icon: "bookmark.fill")
            if !isPrivate { log.record(.storage, .bookmarkSaved) }
        }
        changed()
    }

    func edit(_ link: Link?, shortcut: Bool) {
        editing = link
        present(shortcut ? .shortcut : .bookmark)
    }

    func home() {
        current.reset()
        cancelSearch()
        finding = false
        panel = nil
        if !isPrivate { log.record(.ui, .homeOpened); changed() }
    }

    func setPrivate(_ wanted: Bool) {
        guard wanted != isPrivate else { return }
        cancelSearch()
        finding = false
        current.capturePreview()
        if wanted && privateTabs.isEmpty {
            let blank = BrowserTab(record: TabRecord(), isPrivate: true)
            blank.owner = self
            privateTabs.append(blank)
            privateSelection = blank.id
        }
        isPrivate = wanted
        tabFilter = ""
        current.activate()
    }

    @discardableResult
    func newTab(url: URL? = nil, privateMode: Bool? = nil, record: TabRecord? = nil,
                configuration: WKWebViewConfiguration? = nil) -> BrowserTab {
        let privacy = privateMode ?? isPrivate
        current.capturePreview()
        let tab = BrowserTab(record: record ?? TabRecord(url: url), isPrivate: privacy)
        tab.owner = self
        if privacy {
            privateTabs.append(tab)
            privateSelection = tab.id
        } else {
            regular.insert(tab, at: tab.pinned ? regular.prefix(while: \.pinned).count : regular.count)
            regularSelection = tab.id
            log.record(.tabs, record == nil ? .tabOpened : .tabRestored)
            changed()
        }
        isPrivate = privacy
        finding = false
        cancelSearch()
        panel = nil
        tab.activate(configuration: configuration)
        return tab
    }

    func select(_ tab: BrowserTab) {
        guard tabs.contains(where: { $0 === tab }) else { return }
        if current !== tab { current.capturePreview() }
        if isPrivate {
            privateSelection = tab.id
        } else {
            regularSelection = tab.id
            changed()
            log.record(.tabs, .tabChanged)
        }
        finding = false
        cancelSearch()
        panel = nil
        current.activate()
    }

    func pin(_ tab: BrowserTab) {
        guard tabs.contains(where: { $0 === tab }) else { return }
        tab.pinned.toggle()
        let others = tabs.filter { $0 !== tab }
        var reordered = others
        reordered.insert(tab, at: others.prefix(while: \.pinned).count)
        if isPrivate { privateTabs = reordered } else { regular = reordered; changed() }
    }

    func close(_ tab: BrowserTab) {
        let privacy = tab.isPrivate
        var siblings = privacy ? privateTabs : regular
        guard let index = siblings.firstIndex(where: { $0 === tab }) else { return }
        let wasSelected = (privacy ? privateSelection : regularSelection) == tab.id
        if !privacy, let url = tab.url, Address.storable(url), library.rememberHistory {
            recentlyClosed.insert(tab.record, at: 0)
            recentlyClosed = Array(recentlyClosed.prefix(12))
        }
        tab.dispose()
        siblings.remove(at: index)
        if siblings.isEmpty && !privacy {
            let blank = BrowserTab(record: TabRecord(), isPrivate: false)
            blank.owner = self
            siblings.append(blank)
        }
        let next = siblings.isEmpty ? nil : siblings[min(index, siblings.count - 1)]
        if privacy {
            privateTabs = siblings
            if wasSelected { privateSelection = next?.id }
            if privateTabs.isEmpty {
                ephemeralStore = nil
                isPrivate = false
                cancelSearch()
                finding = false
                tabFilter = ""
            }
        } else {
            regular = siblings
            if wasSelected { regularSelection = next?.id ?? regular[0].id }
            changed()
            log.record(.tabs, .tabClosed)
        }
        if wasSelected {
            finding = false
            cancelSearch()
            current.activate()
        }
    }

    func closeAll(privateMode: Bool) {
        if privateMode {
            privateTabs.forEach { $0.dispose() }
            privateTabs = []
            privateSelection = nil
            ephemeralStore = nil
            isPrivate = false
        } else {
            regular.forEach { $0.dispose() }
            let blank = BrowserTab(record: TabRecord(), isPrivate: false)
            blank.owner = self
            regular = [blank]
            regularSelection = blank.id
            changed()
        }
        cancelSearch()
        finding = false
        tabFilter = ""
        current.activate()
    }

    func reopen() {
        guard !isPrivate, !recentlyClosed.isEmpty else { return }
        newTab(record: recentlyClosed.removeFirst())
    }

    func clearHistory() {
        library.history.removeAll()
        recentlyClosed.removeAll()
        saveNow(flush: true)
        if !isPrivate { log.record(.storage, .closedTabsCleared) }
    }

    func clearSiteData() async {
        guard !clearing else { return }
        clearing = true
        closeAll(privateMode: false)
        closeAll(privateMode: true)
        clearHistory()
        await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                                       modifiedSince: .distantPast)
        clearing = false
        log.record(.storage, .websiteDataCleared)
        show("Browsing data cleared")
    }

    func handleMemoryPressure() {
        for tab in regular + privateTabs {
            tab.preview = nil
            if tab !== current { tab.suspendIfQuiet() }
        }
    }
}
