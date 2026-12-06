import Foundation
import XCTest
@testable import WardruneCore

final class TOTPTests: XCTestCase {
    // RFC 6238 Appendix B seeds as Base32, same vectors as src/totp.test.ts.
    private let seeds = [
        "SHA1": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
        "SHA256": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====",
        "SHA512": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
            + "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA=",
    ]
    private let vectors: [(TimeInterval, String, String)] = [
        (59, "94287082", "SHA1"), (59, "46119246", "SHA256"), (59, "90693936", "SHA512"),
        (1111111109, "07081804", "SHA1"), (1111111109, "68084774", "SHA256"),
        (1111111109, "25091201", "SHA512"), (1111111111, "14050471", "SHA1"),
        (1234567890, "89005924", "SHA1"), (2000000000, "69279037", "SHA1"),
        (20000000000, "65353130", "SHA1"), (20000000000, "77737706", "SHA256"),
        (20000000000, "47863826", "SHA512"),
    ]

    func testMatchesRFC6238Vectors() throws {
        for (time, code, algorithm) in vectors {
            let secret = try XCTUnwrap(seeds[algorithm])
            let totp = try XCTUnwrap(TOTP("otpauth://totp/x?secret=\(secret)&digits=8&algorithm=\(algorithm)"))
            XCTAssertEqual(totp.code(at: Date(timeIntervalSince1970: time)).code, code, "\(algorithm) at \(time)")
        }
    }

    func testBareSecretDefaultsAndCountdown() throws {
        let totp = try XCTUnwrap(TOTP(" gezd gnbv-gy3t qojq gezd gnbv gy3t qojq "))
        XCTAssertEqual(totp.digits, 6)
        XCTAssertEqual(totp.period, 30)
        XCTAssertEqual(totp.algorithm, .sha1)
        let now = totp.code(at: Date(timeIntervalSince1970: 59))
        XCTAssertEqual(now.code, "287082")
        XCTAssertEqual(now.secondsLeft, 1)
        XCTAssertEqual(totp.code(at: Date(timeIntervalSince1970: 60)).secondsLeft, 30)
    }

    func testRejectsUnusableSecrets() {
        for input in [
            "", "not base32!", "otpauth://hotp/x?secret=GEZDGNBV", "otpauth://totp/x",
            "otpauth://totp/x?secret=GEZDGNBV&digits=5", "otpauth://totp/x?secret=GEZDGNBV&period=0",
            "otpauth://totp/x?secret=GEZDGNBV&algorithm=MD5",
        ] {
            XCTAssertNil(TOTP(input), input)
        }
    }

    func testPayloadCarriesTOTPAndOlderPayloadsStillDecode() throws {
        let old = #"{"name":"a","username":"u","password":"p","url":"","tags":[]}"#
        XCTAssertNil(try JSONDecoder().decode(PasswordPayload.self, from: Data(old.utf8)).totp)

        let sent = #"{"name":"a","username":"u","password":"p","url":"","tags":[],"totp":"GEZDGNBV"}"#
        let payload = try JSONDecoder().decode(PasswordPayload.self, from: Data(sent.utf8))
        XCTAssertEqual(payload.totp, "GEZDGNBV")
        // Saved entries keep the secret inside the encrypted vault's entry JSON.
        let entry = MobileEntry(id: UUID(), fields: payload)
        let decoded = try JSONDecoder().decode(MobileEntry.self, from: JSONEncoder().encode(entry))
        XCTAssertEqual(decoded.fields.totp, "GEZDGNBV")
    }
}
