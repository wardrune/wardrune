import AuthenticationServices
import XCTest
@testable import WardruneCore

final class AutoFillTests: XCTestCase {
    private func entry(_ url: String, password: String = "pw", secret: Bool? = nil, kind: String? = nil) -> MobileEntry {
        MobileEntry(id: UUID(), fields: PasswordPayload(
            name: url, username: "me", password: password, url: url, tags: [], secret: secret, kind: kind
        ))
    }

    func testOnlyVisiblePasswordsReachAutoFill() {
        let login = entry("github.com")
        let entries = [login, entry("hidden.example", secret: true), entry("", password: "", kind: "bookmark"), entry("x.com", password: "")]
        XCTAssertEqual(autoFillEntries(entries), [login])
        let identities = autoFillIdentities(entries + [entry("")])
        XCTAssertEqual(identities.map(\.serviceIdentifier.identifier), ["github.com"])
        XCTAssertEqual(identities.first?.recordIdentifier, login.id.uuidString)
    }

    func testDomains() {
        XCTAssertEqual(autoFillDomain("https://www.GitHub.com/login"), "github.com")
        XCTAssertEqual(autoFillDomain(" example.org/path "), "example.org")
        XCTAssertNil(autoFillDomain(""))
        XCTAssertNil(autoFillDomain("not a url"))
    }

    func testMatchesSiteAndSubdomains() {
        let github = entry("github.com")
        func service(_ id: String) -> [ASCredentialServiceIdentifier] { [.init(identifier: id, type: .URL)] }
        XCTAssertTrue(autoFillMatches(github, service("https://gist.github.com/new")))
        XCTAssertTrue(autoFillMatches(github, [.init(identifier: "github.com", type: .domain)]))
        XCTAssertFalse(autoFillMatches(github, service("https://notgithub.com")))
        XCTAssertFalse(autoFillMatches(entry(""), service("https://github.com")))
    }
}
