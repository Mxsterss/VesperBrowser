import Foundation

enum Theme: String, CaseIterable, Identifiable, Codable {
    case lake = "Lake Braies", peak = "Lander’s Peak", pine = "Pine", slate = "Slate"
    case graphite = "Graphite", clay = "Clay", paper = "Paper"
    var id: String { rawValue }
    var landscape: String? {
        switch self {
        case .lake: return "lake"
        case .peak: return "welcome"
        default: return nil
        }
    }
}

struct TabRecord: Codable, Equatable, Identifiable {
    var id: UUID
    var url: URL?
    var title: String
    var pinned: Bool
    var desktop: Bool

    init(id: UUID = UUID(), url: URL? = nil, title: String = "", pinned: Bool = false, desktop: Bool = false) {
        self.id = id
        self.url = url
        self.title = String(title.prefix(250))
        self.pinned = pinned
        self.desktop = desktop
    }
}

struct Library: Codable {
    static let historyLimit = 1500
    static let shortcutLimit = 12

    var shortcuts = Link.defaults
    var bookmarks = [Link]()
    var history = [Link]()
    var session = [TabRecord]()
    var selection: UUID?
    var engine = SearchEngine.duck
    var theme = Theme.lake
    var resume = true
    var clock = false
    var reduceMotion = false
    var rememberHistory = true
    var didWelcome = false
    var shade = 0.30

    mutating func saveTabs(_ regular: [TabRecord], selection: UUID?) {
        guard resume else {
            session = []
            self.selection = nil
            return
        }
        session = regular.map { tab in
            guard let url = tab.url, !Address.storable(url) else { return tab }
            return TabRecord(id: tab.id)
        }
        self.selection = session.first(where: { $0.id == selection })?.id ?? session.first?.id
    }

    mutating func visited(_ link: Link, privateMode: Bool) {
        guard !privateMode, rememberHistory, Address.storable(link.url) else { return }
        history.removeAll { $0.url == link.url }
        history.insert(link, at: 0)
        if history.count > Self.historyLimit { history.removeLast(history.count - Self.historyLimit) }
    }

    func suggestions(_ input: String, privateMode: Bool) -> [Link] {
        let query = input.trimmingCharacters(in: .whitespacesAndNewlines)
        var seen = Set<URL>()
        var items = [Link]()
        for group in [bookmarks, shortcuts, privateMode ? [] : history] {
            for link in group where link.matches(query) && seen.insert(link.url).inserted {
                items.append(link)
                if items.count == 6 { return items }
            }
        }
        return items
    }

    mutating func put(_ link: Link, inShortcuts: Bool) {
        guard Address.storable(link.url) else { return }
        var entries = inShortcuts ? shortcuts : bookmarks
        entries.removeAll { $0.url == link.url && $0.id != link.id }
        if let position = entries.firstIndex(where: { $0.id == link.id }) {
            entries[position] = link
        } else if inShortcuts {
            guard entries.count < Self.shortcutLimit else { return }
            entries.append(link)
        } else {
            entries.insert(link, at: 0)
        }
        if inShortcuts { shortcuts = entries } else { bookmarks = entries }
    }

    mutating func validate() {
        var ids = Set<UUID>()
        session = session.filter { ids.insert($0.id).inserted && ($0.url.map(Address.storable) ?? true) }
        if !resume { session.removeAll() }
        if !session.contains(where: { $0.id == selection }) { selection = session.first?.id }
        shortcuts = Array(shortcuts.filter { Address.storable($0.url) }.prefix(Self.shortcutLimit))
        bookmarks = bookmarks.filter { Address.storable($0.url) }
        history = Array(history.filter { Address.storable($0.url) }.prefix(Self.historyLimit))
        shade = max(0.10, min(0.75, shade))
    }
}

/// One serial writer maintains ordering even if WebKit finishes several tabs together.
/// Browser data stays in Application Support, outside Files and outside the report folder.
final class LibraryStore: @unchecked Sendable {
    private let queue = DispatchQueue(label: "app.vesper.library", qos: .utility)
    private let file: URL
    private var writable = true

    init(folder: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]) {
        file = folder.appendingPathComponent("Vesper", isDirectory: true).appendingPathComponent("Library-1.json")
    }

    func load() throws -> Library {
        try queue.sync {
            let folder = file.deletingLastPathComponent()
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                guard FileManager.default.fileExists(atPath: file.path) else { return Library() }
                var library = try JSONDecoder().decode(Library.self, from: Data(contentsOf: file))
                library.validate()
                return library
            } catch {
                // A locked, damaged or newer file must never be replaced with a fresh library.
                writable = false
                throw error
            }
        }
    }

    func save(_ library: Library, onFailure: @escaping @Sendable (Error) -> Void) {
        queue.async { [self] in
            guard writable else { return }
            do {
                let data = try JSONEncoder().encode(library)
                #if os(iOS)
                try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                #else
                try data.write(to: file, options: .atomic)
                #endif
            } catch { onFailure(error) }
        }
    }

    func flush() { queue.sync {} }
}

enum SafeDownload {
    static func name(_ suggested: String) -> String {
        let unsafe = CharacterSet.controlCharacters
            .union(.illegalCharacters)
            .union(CharacterSet(charactersIn: "/\\:*?\"<>|\u{202a}\u{202b}\u{202c}\u{202d}\u{202e}\u{2066}\u{2067}\u{2068}\u{2069}"))
        let trim = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "."))
        let cleaned = suggested.components(separatedBy: unsafe).joined(separator: "_").trimmingCharacters(in: trim)
        let raw = cleaned as NSString
        let ext = raw.pathExtension
        let suffix = ext.isEmpty || ext.utf8.count > 16 ? "" : "." + ext
        let stem = suffix.isEmpty ? cleaned : raw.deletingPathExtension
        var short = ""
        for char in stem {
            if short.utf8.count + char.utf8.count > 200 { break }
            short.append(char)
        }
        return (short.isEmpty ? "Download" : short) + suffix
    }

    static func available(in folder: URL, name: String, taken: (URL) -> Bool) -> URL {
        let safe = self.name(name) as NSString
        let ext = safe.pathExtension
        let suffix = ext.isEmpty ? "" : "." + ext
        var target = folder.appendingPathComponent(safe as String)
        var count = 2
        while taken(target) {
            target = folder.appendingPathComponent("\(safe.deletingPathExtension) (\(count))\(suffix)")
            count += 1
        }
        return target
    }
}
