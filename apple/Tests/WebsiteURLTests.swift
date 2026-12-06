import XCTest
@testable import WardruneCore

final class WebsiteURLTests: XCTestCase {
    func testOpensHTTPAndBareDomains() {
        XCTAssertEqual(websiteURL("example.com")?.absoluteString, "https://example.com")
        XCTAssertEqual(websiteURL(" https://example.com/login ")?.absoluteString, "https://example.com/login")
        XCTAssertEqual(websiteURL("HTTP://example.com")?.host, "example.com")
        XCTAssertEqual(websiteURL("https://localhost:8080")?.port, 8080)
    }

    func testOtherSchemesStayText() {
        for bad in ["", "  ", "javascript:alert(1)", "JavaScript:alert(1)", "mailto:a@b.com",
                    "file:///etc/passwd", "data:text/html,hi", "tel:123", "https://", "not a url"] {
            XCTAssertNil(websiteURL(bad), bad)
        }
    }
}
