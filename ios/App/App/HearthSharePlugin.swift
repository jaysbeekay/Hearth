import Capacitor
import Foundation
import UIKit
import UniformTypeIdentifiers

/// #1112: the one file last sent to Hearth from another app ("Open in
/// Hearth"), kept in the app's own files until a page takes it. A newer one
/// replaces it. Not Caches, which iOS empties when the phone is short of
/// space: that is when saving to the Inbox fails and the file has to wait.
/// The folder is left out of iCloud and computer backups. The details file is written last, so a copy that was cut
/// short is never handed out. The Android copy is SharedInbox.java.
enum SharedInbox {
    /// MAX_UPLOAD_BYTES in ios-shell/www/app.js.
    static let maxBytes = 15 * 1024 * 1024

    private static let queue = DispatchQueue(label: "com.cjak.hearth.shared-inbox")
    private static var folder: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("shared-inbox", isDirectory: true)
    }
    /// The saved server's origin, or nil in standalone mode or before setup.
    static var savedServer: String? {
        ServerConfigPlugin.normalisedOrigin(UserDefaults.standard.string(forKey: ServerConfigPlugin.serverUrlDefaultsKey))
    }
    private static var file: URL { folder.appendingPathComponent("file") }
    private static var details: URL { folder.appendingPathComponent("details.json") }

    /// Takes the file iOS handed the app, then tells the open page.
    static func receive(_ url: URL) {
        queue.async {
            save(url)
            DispatchQueue.main.async { HearthSharePlugin.current?.fileArrived() }
        }
    }

    /// id with name, mimeType and data (base64), or with error; or nothing.
    static func pending(_ done: @escaping ([String: Any]) -> Void) {
        queue.async {
            guard let saved = try? Data(contentsOf: details) else {
                done([:])
                return
            }
            guard var info = (try? JSONSerialization.jsonObject(with: saved)) as? [String: String] else {
                removeAll()
                done(["id": "", "error": "unreadable"])
                return
            }
            // Sent while connected to another server: not this one's to take.
            if let server = info.removeValue(forKey: "server"), !server.isEmpty, server != savedServer {
                removeAll()
                done([:])
                return
            }
            if info["error"] == nil {
                guard let data = try? Data(contentsOf: file), data.count <= maxBytes else {
                    removeAll()
                    done(["id": "", "error": "unreadable"])
                    return
                }
                info["data"] = data.base64EncodedString()
            }
            done(info)
        }
    }

    /// With an id, forgets only that file, so a newer one that replaced it stays.
    static func clear(id: String?, _ done: @escaping () -> Void) {
        queue.async {
            defer { done() }
            if let id, let saved = try? Data(contentsOf: details),
               let info = (try? JSONSerialization.jsonObject(with: saved)) as? [String: String],
               info["id"] != id {
                return
            }
            removeAll()
        }
    }

    private static func removeAll() {
        try? FileManager.default.removeItem(at: details)
        try? FileManager.default.removeItem(at: file)
    }

    /// A file that can't be kept leaves only the reason.
    private static func save(_ url: URL) {
        removeAll()
        let scoped = url.startAccessingSecurityScopedResource()
        defer {
            if scoped { url.stopAccessingSecurityScopedResource() }
            removeDelivered(url)
        }
        var info: [String: String]
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var kept = folder
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try kept.setResourceValues(values)
            let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            if size > maxBytes {
                info = ["error": "too-large"]
            } else {
                try FileManager.default.copyItem(at: url, to: file)
                info = [
                    "name": url.lastPathComponent,
                    "mimeType": UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
                ]
            }
        } catch {
            try? FileManager.default.removeItem(at: file)
            info = ["error": "unreadable"]
        }
        info["id"] = UUID().uuidString
        // The address can also be changed in the Settings app, with no alert.
        info["server"] = savedServer ?? ""
        guard let json = try? JSONSerialization.data(withJSONObject: info),
              (try? json.write(to: details, options: .atomic)) != nil else {
            removeAll()
            return
        }
    }

    /// iOS hands over a copy in an "Inbox" folder inside the app and never
    /// removes it. Anything elsewhere isn't Hearth's to delete.
    private static func removeDelivered(_ url: URL) {
        let home = URL(fileURLWithPath: NSHomeDirectory()).resolvingSymlinksInPath().path
        let delivered = url.resolvingSymlinksInPath()
        guard delivered.path.hasPrefix(home + "/"),
              case let parent = delivered.deletingLastPathComponent().lastPathComponent,
              parent == "Inbox" || parent.hasSuffix("-Inbox") else { return }
        try? FileManager.default.removeItem(at: delivered)
    }
}

/// Hands the page the file another app sent to Hearth. iOS counterpart of
/// HearthSharePlugin.java. The app's own pages take it in standalone mode,
/// and the saved server's pages in connected mode (PageMessageHandler in
/// MainViewController.swift).
@objc(HearthSharePlugin)
public class HearthSharePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HearthSharePlugin"
    public let jsName = "HearthShare"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    /// The live bridge's instance; a new bridge's takes over in load().
    static weak var current: HearthSharePlugin?

    public override func load() {
        Self.current = self
    }

    /// With no page listening, the next one asks on its own. Main thread only.
    ///
    /// The page hears of the file only once Hearth is back in front, and
    /// after app lock has heard of the return: it says then whether Hearth
    /// locks, and the page mustn't take the file before it knows.
    func fileArrived() {
        // A page off the saved server's address isn't given the file and
        // can't discard it either, so it is dropped rather than left here.
        if let page = bridge?.webView?.url, let local = bridge?.config.localURL,
           page.scheme?.lowercased() != local.scheme?.lowercased() || page.host?.lowercased() != local.host?.lowercased(),
           ServerConfigPlugin.normalisedOrigin(page.absoluteString) != SharedInbox.savedServer {
            SharedInbox.clear(id: nil) {}
            return
        }
        guard UIApplication.shared.applicationState != .active else {
            tell()
            return
        }
        var observer: NSObjectProtocol?
        observer = NotificationCenter.default.addObserver(
            forName: UIScene.didActivateNotification, object: nil, queue: .main
        ) { [weak self] _ in
            if let observer { NotificationCenter.default.removeObserver(observer) }
            DispatchQueue.main.async { self?.tell() }
        }
    }

    private func tell() {
        notifyListeners("sharedFile", data: [:])
    }

    @objc func pending(_ call: CAPPluginCall) {
        SharedInbox.pending { call.resolve($0) }
    }

    @objc func clear(_ call: CAPPluginCall) {
        SharedInbox.clear(id: call.getString("id")) { call.resolve() }
    }
}
