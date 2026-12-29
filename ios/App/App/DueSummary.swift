import Foundation

/// The answers app.js prepared for "What's due in Hearth" (#542): one per day
/// for the next month, and a sentence for any other day. The Due rules and
/// the wording stay in app.js; this only stores the file and looks up a date.
///
/// It names household records outside the encrypted database, so iOS keeps
/// the file encrypted while the phone is locked, and it stays out of backups.
/// Foundation only: tests/ios/DueSummaryChecks.swift compiles it on its own.
enum DueSummary {
    struct Content: Decodable {
        let version: Int
        /// By the phone's date, "2026-12-23".
        let answers: [String: String]
        let otherwise: String
        /// Whether app lock was on when app.js wrote this (#841).
        let appLock: Bool?
    }

    static let version = 1
    static let missing = "Hearth doesn't have a due list yet. Open Hearth, then ask again."
    static let locked = "Hearth is locked. Open Hearth to see what's due."
    static let unreadable = "Hearth couldn't read what's due. Open Hearth, then ask again."

    #if os(macOS)
    // The checks run on a Mac, which refuses this protection to plain programs.
    private static let writeOptions: Data.WritingOptions = [.atomic]
    #else
    private static let writeOptions: Data.WritingOptions = [.atomic, .completeFileProtection]
    #endif

    static var appFolder: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("SiriSummary", isDirectory: true)
    }

    static func file(in folder: URL) -> URL {
        folder.appendingPathComponent("whats-due.json")
    }

    /// Replaces the summary. If that fails the old one is deleted, so Siri
    /// never gives an answer the app has already replaced.
    static func save(_ json: String, in folder: URL) throws {
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            // On the folder, because each write replaces the file and its attributes.
            var folder = folder
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
            try Data(json.utf8).write(to: file(in: folder), options: writeOptions)
        } catch {
            try? clear(in: folder)
            throw error
        }
    }

    static func clear(in folder: URL) throws {
        do {
            try FileManager.default.removeItem(at: file(in: folder))
        } catch CocoaError.fileNoSuchFile {
            // Already gone.
        }
    }

    /// The saved app lock setting. Never set means off; anything but a plain
    /// "off" counts as on.
    static func appLockIsOn(_ setting: Any?) -> Bool {
        guard let setting else { return false }
        return setting as? Bool ?? true
    }

    /// While app lock is on, nothing about a record, however recently Hearth
    /// was unlocked (#841). The setting and the file must both say it is off.
    static func answer(in folder: URL, now: Date, timeZone: TimeZone, lockSetting: Any?) -> String {
        guard !appLockIsOn(lockSetting) else { return locked }
        do {
            let content = try JSONDecoder().decode(Content.self, from: Data(contentsOf: file(in: folder)))
            guard content.version == version else { return unreadable }
            guard content.appLock == false else { return locked }
            return content.answers[day(of: now, in: timeZone)] ?? content.otherwise
        } catch CocoaError.fileReadNoSuchFile {
            return missing
        } catch {
            return unreadable
        }
    }

    /// Always the Gregorian date app.js uses, whatever calendar the phone is set to.
    static func day(of date: Date, in timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}
