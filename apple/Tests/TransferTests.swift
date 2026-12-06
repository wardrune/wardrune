import CryptoKit
import Foundation
import XCTest
@testable import WardruneCore

final class TransferTests: XCTestCase {
    struct Fixture: Decodable {
        let key: String
        let now: Int64
        let response: String
        let fields: PasswordPayload
    }

    func testOpensSharedNodeFixture() throws {
        let url = try XCTUnwrap(Bundle.module.url(
            forResource: "qr-transfer", withExtension: "json", subdirectory: "Fixtures"
        ))
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
        let key = try XCTUnwrap(TransferWire.decode(fixture.key[...]))
        let offer = try TransferOffer(parsing: fixture.response)
        XCTAssertEqual(offer.hosts, ["192.168.10.11"])
        XCTAssertEqual(try offer.open(with: key), fixture.fields)
        XCTAssertNoThrow(try offer.validateTime(Date(timeIntervalSince1970: Double(fixture.now) / 1_000)))
        XCTAssertThrowsError(try offer.validateTime(.distantFuture))
        XCTAssertThrowsError(try offer.open(with: Data(repeating: 0, count: 32)))
        let altered = fixture.response.replacingOccurrences(of: ".12345.", with: ".12346.")
        XCTAssertThrowsError(try TransferOffer(parsing: altered).open(with: key))
        XCTAssertThrowsError(try TransferOffer(parsing: fixture.response + String(repeating: "a", count: 900)))
    }

    @MainActor
    func testScannerCallbacksImportOnceAndCanRetryFailedWrite() async throws {
        var saved: [MobileEntry] = []
        var writes = 0
        let model = MobileVault(
            load: emptyVault,
            fetchKey: { _, code in
                XCTAssertEqual(code.utf8.count, 8)
                try await Task.sleep(for: .milliseconds(30))
                return sampleKey
            }
        ) { entries, _ in
            writes += 1
            if writes == 1 { throw CocoaError(.fileWriteUnknown) }
            saved = entries
        }
        await model.unlock()
        XCTAssertTrue(model.startReceive())
        let response = try makeOffer()
        await withTaskGroup(of: Void.self) { group in
            for _ in 0..<8 {
                group.addTask { await model.scan(response) }
            }
        }
        XCTAssertNotNil(model.preview)
        XCTAssertNil(model.code)
        await model.scan(response)
        XCTAssertFalse(model.save())
        XCTAssertTrue(model.entries.isEmpty)
        XCTAssertNotNil(model.preview)
        XCTAssertTrue(model.save())
        XCTAssertFalse(model.save())
        XCTAssertEqual(writes, 2)
        XCTAssertEqual(saved.map(\.fields), [sampleFields])
        XCTAssertNil(model.sessionID)
    }

    @MainActor
    func testLockAndExpiryClearPendingImport() async throws {
        let now = ContinuousClock.now
        let model = MobileVault(load: emptyVault, fetchKey: { _, _ in sampleKey }) { _, _ in
            XCTFail("Unexpected vault write")
        }
        await model.unlock()
        XCTAssertTrue(model.startReceive(now: now))
        let response = try makeOffer()
        await model.scan(response)
        XCTAssertNotNil(model.preview)
        XCTAssertFalse(model.save(now: now.advanced(by: .seconds(120))))
        XCTAssertNil(model.preview)
        XCTAssertNil(model.sessionID)

        XCTAssertTrue(model.startReceive())
        await model.scan(response)
        XCTAssertNotNil(model.preview)
        model.lock()
        XCTAssertFalse(model.isUnlocked)
        XCTAssertNil(model.sessionID)
        XCTAssertFalse(model.save())
    }

    @MainActor
    func testBackgroundCancelsTheLookupAndDiscardsADeferredResult() async throws {
        let model = MobileVault(
            load: emptyVault,
            fetchKey: { _, _ in
                try? await Task.sleep(for: .seconds(1))
                return sampleKey
            }
        ) { _, _ in XCTFail("Unexpected vault write") }
        await model.unlock()
        XCTAssertTrue(model.startReceive())
        let response = try makeOffer()
        let work = Task { await model.scan(response) }
        while !model.isFetching { await Task.yield() }
        model.lock()
        await work.value
        XCTAssertNil(model.preview)
        XCTAssertNil(model.sessionID)
        XCTAssertFalse(model.isFetching)
    }

    @MainActor
    func testRemovedPasswordCanBeTransferredAgain() async throws {
        var saved: [MobileEntry] = []
        let model = MobileVault(load: emptyVault, fetchKey: { _, _ in sampleKey }) { entries, _ in
            saved = entries
        }
        await model.unlock()
        let response = try makeOffer()
        XCTAssertTrue(model.startReceive())
        await model.scan(response)
        XCTAssertTrue(model.save())
        let first = try XCTUnwrap(model.entries.first)

        model.remove(first.id)
        XCTAssertTrue(model.entries.isEmpty)
        XCTAssertTrue(saved.isEmpty)

        XCTAssertTrue(model.startReceive())
        await model.scan(response)
        XCTAssertTrue(model.save())
        XCTAssertEqual(saved.map(\.fields), [sampleFields])
        XCTAssertNotEqual(saved.first?.id, first.id)
    }

    @MainActor
    func testHiddenListTakesOnlyItsOwnPasswords() async throws {
        var saved: [MobileEntry] = []
        let model = MobileVault(load: emptyVault, fetchKey: { _, _ in sampleKey }) { entries, _ in
            saved = entries
        }
        var hidden = sampleFields
        hidden.secret = true
        await model.unlock()

        XCTAssertTrue(model.startReceive())
        await model.scan(try makeOffer(hidden))
        XCTAssertNil(model.preview)
        XCTAssertEqual(model.importMessage, "Scan an active Wardrune password QR.")

        model.toggleSecret()
        XCTAssertTrue(model.startReceive())
        await model.scan(try makeOffer())
        XCTAssertNil(model.preview)
        XCTAssertTrue(model.startReceive())
        await model.scan(try makeOffer(hidden))
        XCTAssertTrue(model.save())
        XCTAssertEqual(model.entries.map(\.fields), [hidden])

        model.lock()
        await model.unlock()
        XCTAssertFalse(model.showingSecret)
        XCTAssertEqual(saved.map(\.fields), [hidden])
    }

    func testEncryptedVaultRoundTripAndWrongKey() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = VaultStore(directory: dir)
        let key = SymmetricKey(size: .bits256)
        let entries = [MobileEntry(id: UUID(), fields: sampleFields)]
        XCTAssertEqual(try store.load(using: key), [])
        try store.save(entries, using: key)
        let file = try Data(contentsOf: dir.appendingPathComponent("vault.wr"))
        XCTAssertNil(file.range(of: Data(sampleFields.password.utf8)))
        XCTAssertEqual(try VaultStore(directory: dir).load(using: key), entries)
        XCTAssertThrowsError(try store.load(using: SymmetricKey(size: .bits256)))
    }
}

private let sampleKey = Data(repeating: 1, count: 32)
private let sampleFields = PasswordPayload(
    name: "Café 🔐", username: "user", password: "fake-試験", url: "https://example.invalid", tags: ["test"]
)

private let emptyVault: @Sendable () throws -> UnlockedVault = {
    UnlockedVault(key: SymmetricKey(size: .bits256), entries: [])
}

private func makeOffer(_ fields: PasswordPayload = sampleFields) throws -> String {
    let expiry = TransferWire.milliseconds(.now) + 120_000
    let token = TransferWire.encode(Data(repeating: 2, count: 16))
    let hosts = TransferWire.encode(Data([192, 168, 0, 10]))
    let fingerprint = TransferWire.encode(Data(repeating: 3, count: 32))
    let header = "WRQR2.\(token).\(expiry).12345.\(hosts).\(fingerprint)"
    let packet = try XCTUnwrap(AES.GCM.seal(
        JSONEncoder().encode(fields), using: SymmetricKey(data: sampleKey),
        authenticating: Data(header.utf8)
    ).combined)
    return "\(header).\(TransferWire.encode(packet))"
}
