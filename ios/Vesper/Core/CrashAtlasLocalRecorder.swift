// Vesper's implementation of the Crash Atlas schema 1 format.
// This is an event recorder. It does not collect native stacks or upload files.
import Foundation
#if os(iOS)
import UIKit
#endif

final class CrashAtlasLocalRecorder: @unchecked Sendable {
    static let shared = CrashAtlasLocalRecorder()

    enum Category: String { case app, ui, tabs, storage, navigation, download }
    // Closed vocabularies prevent accidental logging of URLs, page text or form fields.
    enum Event: String {
        case launch, active, background, foreground, memoryWarning, terminate
        case welcomeOpened, welcomeFinished, homeOpened, searchOpened, searchSubmitted
        case tabsOpened, tabOpened, tabChanged, tabClosed, tabRestored, tabSuspended
        case libraryOpened, settingsOpened, bookmarkSaved, shortcutSaved, dataCleared
        case loadLibrary, librarySaved, libraryLoaded, saveLibrary
        case loadStarted, response, loadFinished, loadFailed, webProcessStopped
        case downloadRequested, downloadStarted, downloadSaved, downloadCancelled, downloadFailed
        case findOpened, shared, themeChanged, websiteDataCleared, closedTabsCleared
    }

    private let queue = DispatchQueue(label: "app.vesper.local-diagnostics", qos: .utility)
    private let folder: URL
    private let maxSessions: Int
    private let maxSegments: Int
    private let segmentLimit: Int
    private var directory: URL?
    private var header = Data()
    private var handle: FileHandle?
    private var segment = 0
    private var length = 0
    private var sequence = 0
    private var failed = false
    #if os(iOS)
    private var observers: [NSObjectProtocol] = []
    #endif

    init(folder: URL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("CrashAtlas", isDirectory: true),
         sessions: Int = 5, segments: Int = 3, bytes: Int = 4 * 1024 * 1024) {
        self.folder = folder
        maxSessions = max(1, sessions)
        maxSegments = max(1, segments)
        segmentLimit = max(1024, bytes)
    }

    private func milliseconds() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    private func encoded(_ json: [String: Any]) throws -> Data {
        var line = try JSONSerialization.data(withJSONObject: json, options: [.sortedKeys, .withoutEscapingSlashes])
        line.append(10)
        return line
    }

    func start() {
        queue.sync {
            guard directory == nil, !failed else { return }
            let fm = FileManager.default
            do {
                try fm.createDirectory(at: folder, withIntermediateDirectories: true)
                guard try folder.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true
                    else { failed = true; return }
                #if os(iOS)
                var reportRoot = folder
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try reportRoot.setResourceValues(values)
                #endif
                let previous = try fm.contentsOfDirectory(at: folder,
                    includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                    .filter { url in
                        guard url.lastPathComponent.range(of: #"^\d{13}-[A-F0-9-]{36}$"#, options: .regularExpression) != nil,
                              let info = try? url.resourceValues(forKeys: [.isDirectoryKey,.isSymbolicLinkKey])
                        else { return false }
                        return info.isDirectory == true && info.isSymbolicLink != true
                    }.sorted { $0.lastPathComponent > $1.lastPathComponent }
                for old in previous.dropFirst(maxSessions - 1) { try fm.removeItem(at: old) }
                let sessionID = UUID().uuidString
                let start = milliseconds()
                let root = folder.appendingPathComponent("\(start)-\(sessionID)", isDirectory: true)
                try fm.createDirectory(at: root, withIntermediateDirectories: false)
                directory = root
                let info = Bundle.main
                var machine = utsname()
                uname(&machine)
                let model = withUnsafeBytes(of: machine.machine) {
                    String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self)
                }
                header = try encoded([
                    "kind": "session", "schema": 1, "recorder_version": "vesper-1",
                    "session_id": sessionID, "started_at": start,
                    "app": info.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Vesper",
                    "bundle": info.bundleIdentifier ?? "local.tests",
                    "version": info.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "testing",
                    "build": info.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0",
                    "os": ProcessInfo.processInfo.operatingSystemVersionString, "device": model,
                    "privacy": ["local_only": true, "urls": false, "user_input": false, "private_navigation": false]
                ])
                try rotate()
            } catch { failed = true }
        }
    }

    private func rotate() throws {
        guard let directory else { return }
        try handle?.close()
        segment += 1
        func path(_ offset: Int) -> URL {
            directory.appendingPathComponent(String(format: "events-%05d.jsonl", offset))
        }
        let url = path(segment)
        try header.write(to: url, options: .withoutOverwriting)
        handle = try FileHandle(forWritingTo: url)
        try handle?.seekToEnd()
        length = header.count
        if segment > maxSegments {
            try FileManager.default.removeItem(at: path(segment - maxSegments))
        }
    }

    private func append(_ category: Category, _ event: Event, _ details: [String: Any]) {
        queue.sync {
            guard !failed, handle != nil else { return }
            do {
                sequence += 1
                let data = try encoded(["kind": "event", "ts": milliseconds(), "sequence": sequence,
                                        "category": category.rawValue, "event": event.rawValue, "details": details])
                if length + data.count > segmentLimit { try rotate() }
                try handle?.write(contentsOf: data)
                try handle?.synchronize()
                length += data.count
            } catch {
                failed = true
                try? handle?.close()
                handle = nil
            }
        }
    }

    func record(_ category: Category, _ event: Event, status: Int? = nil, bytes: Int64? = nil) {
        var details = [String: Any]()
        if let status { details["status"] = status }
        if let bytes { details["bytes"] = bytes }
        append(category, event, details)
    }

    func error(_ error: Error, operation: Event, category: Category = .storage) {
        let ns = error as NSError
        let allowed = [NSURLErrorDomain, NSCocoaErrorDomain, NSPOSIXErrorDomain, "WKErrorDomain",
                       "WebKitErrorDomain", "NSOSStatusErrorDomain"]
        append(category, operation, ["operation": operation.rawValue,
            "domain": allowed.contains(ns.domain) ? ns.domain : "other", "code": ns.code])
    }

    #if os(iOS)
    @MainActor func observeLifecycle() {
        guard observers.isEmpty else { return }
        let events: [(Notification.Name, Event)] = [
            (UIApplication.didBecomeActiveNotification, .active),
            (UIApplication.didEnterBackgroundNotification, .background),
            (UIApplication.willEnterForegroundNotification, .foreground),
            (UIApplication.didReceiveMemoryWarningNotification, .memoryWarning),
            (UIApplication.willTerminateNotification, .terminate)
        ]
        for (name, event) in events {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) {
                [weak self] _ in self?.record(.app, event)
            })
        }
    }
    #endif
}
