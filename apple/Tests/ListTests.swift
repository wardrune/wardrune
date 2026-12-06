import CryptoKit
import Foundation
import XCTest
@testable import WardruneCore

final class ListTests: XCTestCase {
    func testPinnedFirstThenAToZ() {
        let entries = [entry("item 10"), entry("beta"), entry("Alpha"), entry("item 2"), entry("zeta", pinned: true)]
        XCTAssertEqual(listed(entries).map(\.fields.name), ["zeta", "Alpha", "beta", "item 2", "item 10"])
    }

    func testSearchMatchesNameUsernameWebsiteAndTags() {
        let entries = [
            entry("GitHub", username: "octo", url: "github.com", tags: ["work"]),
            entry("Bank", username: "me@mail.invalid", url: "https://bank.example", tags: ["money"])
        ]
        for (query, name) in [("git", "GitHub"), ("OCTO", "GitHub"), ("bank.ex", "Bank"), ("mone", "Bank"), (" hub ", "GitHub")] {
            XCTAssertEqual(listed(entries, matching: query).map(\.fields.name), [name], query)
        }
        XCTAssertEqual(listed(entries, matching: "").count, 2)
        XCTAssertTrue(listed(entries, matching: "nothing").isEmpty)
    }

    @MainActor
    func testPinSurvivesReloadAndSearchStaysInItsList() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = VaultStore(directory: dir)
        let key = SymmetricKey(size: .bits256)
        let hidden = MobileEntry(id: UUID(), fields: PasswordPayload(
            name: "Mail hidden", username: "", password: "p", url: "", tags: [], secret: true
        ))
        let start = [entry("Mail"), entry("News"), hidden]
        let model = MobileVault(
            load: { UnlockedVault(key: key, entries: start) }, fetchKey: { _, _ in Data() }
        ) { try store.save($0, using: $1) }
        await model.unlock()

        XCTAssertEqual(listed(model.entries, matching: "mail").map(\.fields.name), ["Mail"])
        model.setPinned(start[1].id, true)
        XCTAssertEqual(listed(model.entries).map(\.fields.name), ["News", "Mail"])

        let reloaded = try store.load(using: key)
        XCTAssertEqual(reloaded.first { $0.id == start[1].id }?.pinned, true)
        XCTAssertEqual(reloaded.first { $0.id == start[0].id }?.pinned, nil)

        model.setPinned(start[1].id, false)
        XCTAssertEqual(try store.load(using: key).first { $0.id == start[1].id }?.pinned, nil)
    }

    func testOlderVaultEntryWithoutPinnedDecodes() throws {
        let json = #"{"id":"6F9619FF-8B86-D011-B42D-00C04FC964FF","fields":{"name":"a","username":"","password":"p","url":"","tags":[]}}"#
        XCTAssertNil(try JSONDecoder().decode(MobileEntry.self, from: Data(json.utf8)).pinned)
    }
}

private func entry(
    _ name: String, username: String = "", url: String = "", tags: [String] = [], pinned: Bool? = nil
) -> MobileEntry {
    MobileEntry(
        id: UUID(),
        fields: PasswordPayload(name: name, username: username, password: "p", url: url, tags: tags),
        pinned: pinned
    )
}
