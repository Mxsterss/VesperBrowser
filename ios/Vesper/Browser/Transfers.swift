import Foundation
import WebKit
import Observation

@MainActor @Observable
final class Transfer: Identifiable {
    let id = UUID()
    let download: WKDownload
    let privateMode: Bool
    let tabID: UUID
    var name = "Download"
    var bytes: Int64 = 0
    var fraction: Double?
    var pendingPath: URL?
    @ObservationIgnored var observer: NSKeyValueObservation?

    init(download: WKDownload, tab: BrowserTab) {
        self.download = download
        privateMode = tab.isPrivate
        tabID = tab.id
    }

    func watch() {
        observer = download.progress.observe(\.completedUnitCount, options: [.initial, .new]) { [weak self] value, _ in
            let bytes = value.completedUnitCount
            let fraction = value.isIndeterminate ? nil : value.fractionCompleted
            Task { @MainActor in
                self?.bytes = bytes
                self?.fraction = fraction
            }
        }
    }
}

struct SavedFile: Identifiable {
    let url: URL
    let date: Date
    let size: Int64
    var id: URL { url }
}

@MainActor @Observable
final class Transfers: NSObject, WKDownloadDelegate {
    private(set) var active = [Transfer]()
    private(set) var saved = [SavedFile]()
    private(set) var request: Transfer?
    var asking = false
    var errorMessage: String?
    @ObservationIgnored weak var browser: Browser?
    @ObservationIgnored private var destination: ((URL?) -> Void)?
    @ObservationIgnored private let fm = FileManager.default
    private var directory: URL {
        fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Downloads", isDirectory: true)
    }
    private var staging: URL {
        fm.temporaryDirectory.appendingPathComponent("VesperTransfers", isDirectory: true)
    }

    override init() {
        super.init()
        // WebKit transfers do not survive termination. Only purge our own temporary subfolder.
        try? fm.removeItem(at: staging)
    }

    private func checkDirectory(_ folder: URL) throws {
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        let info = try folder.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard info.isDirectory == true && info.isSymbolicLink != true else { throw CocoaError(.fileWriteNoPermission) }
    }

    func refresh() {
        do {
            try checkDirectory(directory)
            let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
            saved = try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys),
                                               options: [.skipsHiddenFiles]).compactMap { file -> SavedFile? in
                guard let info = try? file.resourceValues(forKeys: keys),
                      info.isRegularFile == true, info.isSymbolicLink != true else { return nil }
                return SavedFile(url: file, date: info.contentModificationDate ?? .distantPast,
                                 size: Int64(info.fileSize ?? 0))
            }.sorted { $0.date > $1.date }
        } catch { saved = []; errorMessage = "Couldn’t open the Downloads folder." }
    }

    func owns(_ tab: BrowserTab) -> Bool { active.contains { $0.tabID == tab.id } }

    func accept(_ download: WKDownload, from tab: BrowserTab) {
        guard active.count < 6, request == nil else {
            download.cancel { _ in }
            return
        }
        let item = Transfer(download: download, tab: tab)
        active.append(item)
        download.delegate = self
        if !item.privateMode { CrashAtlasLocalRecorder.shared.record(.download, .downloadRequested) }
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let item = active.first(where: { $0.download === download }), request == nil,
              browser?.current.id == item.tabID, browser?.panel == nil else {
            completionHandler(nil)
            active.removeAll { $0.download === download }
            return
        }
        item.name = SafeDownload.name(suggestedFilename)
        request = item
        destination = completionHandler
        asking = true
    }

    func answer(_ accept: Bool) {
        guard let item = request, let callback = destination else { return }
        destination = nil
        request = nil
        asking = false
        guard accept else {
            active.removeAll { $0 === item }
            callback(nil)
            if !item.privateMode { CrashAtlasLocalRecorder.shared.record(.download, .downloadCancelled) }
            return
        }
        do {
            try checkDirectory(staging)
            let temp = staging.appendingPathComponent(item.id.uuidString + ".part")
            item.pendingPath = temp
            item.watch()
            callback(temp)
            browser?.show("Download started", icon: "arrow.down.circle")
            if !item.privateMode { CrashAtlasLocalRecorder.shared.record(.download, .downloadStarted) }
        } catch {
            callback(nil)
            fail(item, error)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let item = active.first(where: { $0.download === download }), let temp = item.pendingPath else { return }
        do {
            try checkDirectory(directory)
            let target = SafeDownload.available(in: directory, name: item.name) { fm.fileExists(atPath: $0.path) }
            try fm.moveItem(at: temp, to: target)
            if !item.privateMode {
                CrashAtlasLocalRecorder.shared.record(.download, .downloadSaved, bytes: item.download.progress.completedUnitCount)
            }
            finish(item)
            refresh()
            browser?.show("Saved to Downloads", icon: "arrow.down.circle.fill")
        } catch { fail(item, error) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard let item = active.first(where: { $0.download === download }) else { return }
        fail(item, error)
    }

    private func fail(_ item: Transfer, _ error: Error) {
        finish(item)
        errorMessage = "Couldn’t save this file. Check storage and try again."
        if !item.privateMode { CrashAtlasLocalRecorder.shared.error(error, operation: .downloadFailed, category: .download) }
    }

    private func finish(_ item: Transfer) {
        if request === item { answer(false) }
        item.observer = nil
        item.download.delegate = nil
        active.removeAll { $0 === item }
        if let url = item.pendingPath { try? fm.removeItem(at: url) }
    }

    func cancel(_ item: Transfer) {
        if request === item { answer(false); return }
        let path = item.pendingPath
        finish(item)
        item.download.cancel { _ in
            if let path { try? FileManager.default.removeItem(at: path) }
        }
        if !item.privateMode { CrashAtlasLocalRecorder.shared.record(.download, .downloadCancelled) }
    }

    func remove(_ file: SavedFile) {
        guard saved.contains(where: { $0.id == file.id }) else { return }
        do {
            try checkDirectory(directory)
            try fm.removeItem(at: file.url)
        } catch { errorMessage = "Couldn’t delete this file." }
        refresh()
    }
}
