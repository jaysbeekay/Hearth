import Foundation

// Checks for ios/App/App/DueSummary.swift (#542), run on a Mac by the iOS
// check workflow. The app has no Xcode test target, and the file only needs
// Foundation, so the two compile together into a small command-line program:
//   swiftc -parse-as-library ios/App/App/DueSummary.swift tests/ios/DueSummaryChecks.swift -o /tmp/due-summary-checks && /tmp/due-summary-checks
@main
struct DueSummaryChecks {
    static var failures = 0

    static func expect<T: Equatable>(_ actual: T, _ expected: T, _ name: String) {
        if actual == expected {
            print("ok: \(name)")
        } else {
            failures += 1
            print("FAILED: \(name)\n  expected \(expected)\n  got      \(actual)")
        }
    }

    static func main() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("due-summary-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let sydney = TimeZone(identifier: "Australia/Sydney")!
        let clock = ISO8601DateFormatter()
        func ask(_ time: String, _ zone: TimeZone = sydney, lock: Any? = nil) -> String {
            DueSummary.answer(in: folder, now: clock.date(from: time)!, timeZone: zone, lockSetting: lock)
        }
        func store(_ text: String) throws { try Data(text.utf8).write(to: DueSummary.file(in: folder)) }
        let summary = #"{"version":1,"generatedAt":"x","appLock":false,"answers":{"2026-12-31":"Thursday","2027-01-01":"Friday 100% %@"},"otherwise":"Open Hearth"}"#

        expect(ask("2026-12-31T12:00:00+11:00"), DueSummary.missing, "no summary")
        try DueSummary.clear(in: folder)

        try DueSummary.save(summary, in: folder)
        expect(ask("2026-12-31T23:59:59+11:00"), "Thursday", "a second before midnight, and before the new year")
        expect(ask("2027-01-01T00:00:00+11:00"), "Friday 100% %@", "at midnight, with the text left as it is")
        expect(ask("2027-01-01T00:00:00+11:00", TimeZone(identifier: "America/New_York")!), "Thursday", "the date where the phone is")
        expect(ask("2027-01-02T00:00:00+11:00"), "Open Hearth", "after the last answer")
        expect(ask("2026-12-30T12:00:00+11:00"), "Open Hearth", "a clock set back before the first answer")
        expect(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true, "left out of backups")

        // App lock (#841): with it on, or in any doubt, no record is named.
        let noon = "2026-12-31T12:00:00+11:00"
        expect(ask(noon, lock: false), "Thursday", "app lock turned off")
        expect(ask(noon, lock: true), DueSummary.locked, "app lock on, even with a summary left behind")
        expect(ask(noon, lock: "?"), DueSummary.locked, "an app lock setting that isn't yes or no")
        try store(summary.replacingOccurrences(of: "\"appLock\":false", with: "\"appLock\":true"))
        expect(ask(noon), DueSummary.locked, "a summary that says app lock is on")
        try store(summary.replacingOccurrences(of: "\"appLock\":false,", with: ""))
        expect(ask(noon), DueSummary.locked, "a summary that doesn't say")
        try DueSummary.clear(in: folder)
        expect(ask(noon, lock: true), DueSummary.locked, "app lock on, with no summary")

        try store("{\"version\":1,")
        expect(ask("2026-12-31T12:00:00+11:00"), DueSummary.unreadable, "a cut-off file")
        try store(summary.replacingOccurrences(of: "\"version\":1", with: "\"version\":2"))
        expect(ask("2026-12-31T12:00:00+11:00"), DueSummary.unreadable, "a version this app doesn't know")

        try DueSummary.save(summary, in: folder)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: DueSummary.file(in: folder).path)
        expect(ask("2026-12-31T12:00:00+11:00"), DueSummary.unreadable, "a file that can't be opened, as while the phone is locked")

        try DueSummary.clear(in: folder)
        expect(ask("2026-12-31T12:00:00+11:00"), DueSummary.missing, "after it is deleted")

        // A folder that can't be written to: the save fails and says so.
        let blocked = folder.appendingPathComponent("a-file")
        try Data().write(to: blocked)
        var threw = false
        do { try DueSummary.save(summary, in: blocked) } catch { threw = true }
        expect(threw, true, "a failed save is reported")

        if failures > 0 { exit(1) }
    }
}
