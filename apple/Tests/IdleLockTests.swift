import XCTest
@testable import WardruneCore

final class IdleLockTests: XCTestCase {
    func testTimeoutMatchesTUI() {
        XCTAssertEqual(idleLockTimeout(environment: [:]), .seconds(300))
        XCTAssertEqual(idleLockTimeout(environment: ["WARDRUNE_IDLE_LOCK_MS": "1500"]), .milliseconds(1500))
        for bad in ["", "0", "-5", "abc", "inf"] {
            XCTAssertEqual(idleLockTimeout(environment: ["WARDRUNE_IDLE_LOCK_MS": bad]), .seconds(300), bad)
        }
    }
}
