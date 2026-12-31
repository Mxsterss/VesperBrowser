import Foundation

@main enum RecorderChecks {
    static func main() throws {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? fm.removeItem(at: folder) }
        func list(_ url: URL) throws -> [URL] {
            try fm.contentsOfDirectory(at: url, includingPropertiesForKeys: nil).sorted { $0.path < $1.path }
        }
        for _ in 0..<6 {
            let recorder = CrashAtlasLocalRecorder(folder: folder, sessions: 3, segments: 2, bytes: 1900)
            recorder.start()
            recorder.start()
            recorder.record(.app, .launch)
            DispatchQueue.concurrentPerform(iterations: 35) { i in
                recorder.record(.navigation, .response, status: 200, bytes: Int64(i))
            }
            recorder.error(NSError(domain: NSURLErrorDomain, code: -1001,
                        userInfo: [NSLocalizedDescriptionKey: "NEVER_WRITE_SECRET"]),
                        operation: .loadFailed, category: .navigation)
            recorder.error(NSError(domain: "NEVER_WRITE_SECRET", code: 4), operation: .loadLibrary)
            // Check while the recorder is still alive. Each event must already be readable.
            let dirs = try list(folder)
            precondition(!dirs.isEmpty && dirs.count <= 3)
            let segments = try list(dirs.last!)
            precondition(segments.count == 2)
            var seen = 0
            for file in segments {
                let data = try Data(contentsOf: file)
                let text = String(decoding: data, as: UTF8.self)
                precondition(data.count <= 1900 && !text.contains("NEVER_WRITE_SECRET") && text.hasSuffix("\n"))
                let records = try text.split(separator:"\n").map {
                    try JSONSerialization.jsonObject(with: Data($0.utf8)) as! [String:Any]
                }
                precondition(records.first?["kind"] as? String == "session")
                precondition(records.first?["schema"] as? Int == 1)
                for record in records.dropFirst() {
                    let seq = record["sequence"] as! Int
                    precondition(record["kind"] as? String == "event" && (seen == 0 || seq == seen + 1))
                    seen = seq
                }
            }
            precondition(seen == 38)
        }
        let retained = try list(folder)
        precondition(retained.count == 3)
        print("PASS  concurrent, flushed, rolling local JSONL and redacted errors")
    }
}
