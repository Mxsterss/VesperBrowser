import Foundation

enum SearchEngine: String, Codable, CaseIterable, Identifiable {
    case duck = "DuckDuckGo", startpage = "Startpage", google = "Google", bing = "Bing"

    var id: String { rawValue }

    func search(_ text: String) -> URL? {
        let endpoint: String
        switch self {
        case .duck: endpoint = "https://duckduckgo.com/"
        case .startpage: endpoint = "https://www.startpage.com/sp/search"
        case .google: endpoint = "https://www.google.com/search"
        case .bing: endpoint = "https://www.bing.com/search"
        }
        var components = URLComponents(string: endpoint)
        components?.queryItems = [URLQueryItem(name: self == .startpage ? "query" : "q", value: text)]
        // A literal plus is otherwise decoded as a space by form-based search engines.
        let encoded = components?.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        components?.percentEncodedQuery = encoded
        return components?.url
    }
}

enum Address {
    enum Target: Equatable {
        case website(URL), search(URL), invalid

        var url: URL? {
            switch self {
            case .website(let value), .search(let value): return value
            case .invalid: return nil
            }
        }
    }

    static func resolve(_ input: String, engine: SearchEngine = .duck) -> Target {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.utf8.count <= 16_384 else { return .invalid }
        if let page = website(text) { return .website(page) }
        // Never send an explicit, malformed URL or a local URI to a search service.
        if text.contains("://") || text.range(
            of: #"^(file|javascript|view-source|about|data|blob|http|https|tel|mailto|sms|intent|itms-apps):"#,
            options: [.regularExpression, .caseInsensitive]
        ) != nil { return .invalid }
        guard let query = engine.search(text) else { return .invalid }
        return .search(query)
    }

    static func website(_ input: String) -> URL? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !text.contains("\\"), text.utf8.count <= 16_384,
              !text.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        let explicit = text.lowercased().hasPrefix("http://") || text.lowercased().hasPrefix("https://")
        if !explicit && (text.contains("://") || text.contains(where: { $0.isWhitespace })) { return nil }
        let address = explicit ? text : "https://" + text
        guard let parts = URLComponents(string: address), let url = parts.url, isWeb(url),
              let host = url.host, !host.isEmpty, !host.contains(".."),
              !host.hasPrefix("."), !host.contains("%"),
              parts.port.map({ (1...65535).contains($0) }) ?? true
        else { return nil }
        if !explicit && !(host.contains(".") || host.contains(":") || host.lowercased() == "localhost") {
            return nil
        }
        return url
    }

    static func isWeb(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), ["https","http"].contains(scheme),
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil else { return false }
        return true
    }

    static func domain(_ url: URL?) -> String {
        guard let url, isWeb(url), var host = url.host?.lowercased() else { return "New Tab" }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        if let port = url.port, !(url.scheme == "https" && port == 443 || url.scheme == "http" && port == 80) {
            host += ":\(port)"
        }
        return host
    }

    // Some callback pages put credentials or short-lived codes in a URL.
    // Avoid persisting these pages in the session, history or bookmarks.
    static func storable(_ url: URL) -> Bool {
        guard isWeb(url), url.absoluteString.utf8.count <= 16_384 else { return false }
        let value = url.absoluteString.removingPercentEncoding ?? url.absoluteString
        return value.range(
            of: #"[?#&](?:access_token|refresh_token|token|id_token|code|password|auth|api_key|session_id)="#,
            options: [.regularExpression,.caseInsensitive]
        ) == nil
    }
}

struct Link: Identifiable, Equatable, Codable {
    let id: UUID
    var title: String
    var url: URL
    var date: Date

    init(id: UUID = UUID(), title: String, url: URL, date: Date = Date()) {
        self.id = id
        let label = title.trimmingCharacters(in: .whitespacesAndNewlines)
        self.title = label.isEmpty ? Address.domain(url) : String(label.prefix(250))
        self.url = url
        self.date = date
    }

    func matches(_ text: String) -> Bool {
        text.isEmpty || title.localizedCaseInsensitiveContains(text)
            || url.absoluteString.localizedCaseInsensitiveContains(text)
    }

    static let defaults: [Link] = [
        ("YouTube", "https://www.youtube.com/"), ("GitHub", "https://github.com/"),
        ("Reddit", "https://www.reddit.com/"), ("Spotify", "https://open.spotify.com/"),
        ("Wikipedia", "https://www.wikipedia.org/")
    ].compactMap { title, value in URL(string: value).map { Link(title: title, url: $0) } }

    // Offline artwork only. Typing in the search field never fetches a favicon.
    var artwork: String? {
        switch Address.domain(url) {
        case "youtube.com", "m.youtube.com": return "YoutubeMark"
        case "github.com": return "GithubMark"
        case "reddit.com": return "RedditMark"
        case "spotify.com", "open.spotify.com": return "SpotifyMark"
        case "wikipedia.org", "en.wikipedia.org": return "WikipediaMark"
        default: return nil
        }
    }
}
