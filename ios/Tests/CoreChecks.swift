import Foundation

@main enum CoreChecks {
    static func main() throws {
        for value in ["example.org", "example.org/path?x=5", "https://sub.domain.test/path?q=hello world",
                      "bücher.de", "localhost:8055", "127.0.0.1:8022/a", "http://[::1]:8022/"] {
            guard case .website(let u) = Address.resolve(value), Address.isWeb(u) else {
                fatalError("Expected website for \(value)")
            }
        }
        for value in ["", "  ", "file:///etc/hidden", "javascript:alert(1)", "https://user:pass@example.org",
                      "https:///empty", "App://bad", "mailto:test@invalid.test", "https://a.com:65536/",
                      "data:text/html,test", "HTTPS://example.org\\@other.site"] {
            precondition(Address.resolve(value) == .invalid, "Invalid address accepted: \(value)")
        }
        let query = "c++ & photos 🍐 #2026?"
        for engine in SearchEngine.allCases {
            guard case .search(let u) = Address.resolve(query, engine: engine),
                  u.scheme == "https", !u.absoluteString.contains("+"),
                  URLComponents(url: u, resolvingAgainstBaseURL: false)?.queryItems?.first?.value == query else {
                fatalError("Search encoding failed")
            }
        }
        precondition(Address.resolve("hello").url?.host == "duckduckgo.com")
        precondition(Address.domain(URL(string: "https://www.example.org/w?q=7")) == "example.org")
        precondition(Address.domain(URL(string: "http://www.example.org:93/page")) == "example.org:93")
        let safe = URL(string: "https://docs.example.org/guide")!
        let sensitive = URL(string: "https://www.example.org/#access_token=secret")!
        precondition(!Address.storable(sensitive))
        precondition(!Address.storable(URL(string: "https://site.test/signin?%63ode=foo")!))
        precondition(Address.storable(safe))

        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let store = LibraryStore(folder: tmp)
        var library = try store.load()
        precondition(library.shortcuts.count == 5 && library.session.isEmpty && library.engine == .duck)
        let record = Link(title: "Visitor", url: safe)
        library.visited(record, privateMode: true)
        library.visited(Link(title: "Sensitive", url: sensitive), privateMode: false)
        precondition(library.history.isEmpty)
        library.visited(record, privateMode: false)
        library.visited(record, privateMode: false)
        precondition(library.history.count == 1)
        precondition(library.suggestions("visitor", privateMode: true).isEmpty)
        precondition(library.suggestions("visitor", privateMode: false).count == 1)
        library.put(record, inShortcuts: false)
        library.put(Link(title: "Renamed", url: safe), inShortcuts: false)
        precondition(library.bookmarks.count == 1 && library.bookmarks.first?.title == "Renamed")
        library.put(Link(title: "Secret", url: sensitive), inShortcuts: true)
        precondition(library.shortcuts.count == 5)
        let saved = TabRecord(url: safe, title:"Keep", pinned: true)
        library.saveTabs([saved, TabRecord(url: sensitive, title: "Discard")], selection: saved.id)
        precondition(library.session[1].url == nil && library.session[1].title.isEmpty)
        store.save(library) { _ in fatalError("Could not save library") }
        store.flush()
        let read = try store.load()
        precondition(read.session.first == saved && read.selection == saved.id && read.bookmarks.count == 1)
        library.resume = false
        library.saveTabs([saved], selection: saved.id)
        precondition(library.session.isEmpty && library.selection == nil)
        let original = tmp.appendingPathComponent("Vesper/Library-1.json")
        let originalData = try Data(contentsOf: original)
        precondition(!String(decoding: originalData, as: UTF8.self).contains("access_token"))
        try Data("damaged".utf8).write(to: original)
        do { _ = try store.load(); fatalError("Expected failed load") } catch { }
        store.save(library) { _ in fatalError("Bad store was re-opened") }
        store.flush()
        let after = try Data(contentsOf: original)
        precondition(after == Data("damaged".utf8))

        for value in ["../secret.app", "/tmp/file", "file\\bad", " ", String(repeating: "🍐", count: 260)+".jpg",
                      "a.pdf\u{202e}exe", ".."] {
            let item = SafeDownload.name(value)
            precondition(!item.isEmpty && !item.hasPrefix(".") && !item.contains("/") && !item.contains("\\"))
            precondition(item.utf8.count < 230 && !item.contains("\u{202e}"))
        }
        let file = SafeDownload.available(in:tmp, name:"file.mov") { $0.lastPathComponent == "file.mov" }
        precondition(file.lastPathComponent == "file (2).mov")
        print("PASS  navigation, query encoding, privacy, session restore, durable storage and downloads")
    }
}
