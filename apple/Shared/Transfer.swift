import CryptoKit
import Foundation

struct PasswordPayload: Codable, Equatable, Sendable {
    let name: String
    let username: String
    let password: String
    let url: String
    let tags: [String]
    /// Sent from the TUI's hidden vault; such passwords live only in the hidden list.
    var secret: Bool? = nil
}

enum TransferError: Error {
    case invalidResponse, expired
}

enum TransferWire {
    static let lifetime: Duration = .seconds(120)
    static let lifetimeMilliseconds: Int64 = 120_000
    static let payloadLimit = 512
    static let responseLimit = 900

    static func encode(_ bytes: Data) -> String {
        bytes.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func decode(_ value: Substring) -> Data? {
        let standard = value.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let padding = String(repeating: "=", count: (4 - standard.utf8.count % 4) % 4)
        guard let bytes = Data(base64Encoded: standard + padding), encode(bytes) == value else {
            return nil
        }
        return bytes
    }

    static func milliseconds(_ date: Date) -> Int64 {
        Int64(date.timeIntervalSince1970 * 1_000)
    }
}

struct TransferOffer: Sendable {
    let token: Data
    let expiresAt: Int64
    let port: UInt16
    let hosts: [String]
    let fingerprint: Data
    private let header: Data
    private let packet: Data

    init(parsing text: String) throws {
        guard text.utf8.count <= TransferWire.responseLimit else { throw TransferError.invalidResponse }
        let fields = text.split(separator: ".", omittingEmptySubsequences: false)
        guard fields.count == 7, fields[0] == "WRQR2",
              let token = TransferWire.decode(fields[1]), token.count == 16,
              fields[2].utf8.count == 13, let expiresAt = Int64(fields[2]), expiresAt > 0,
              let port = UInt16(fields[3]), port > 0, String(port) == fields[3],
              let addresses = TransferWire.decode(fields[4]), (4...32).contains(addresses.count),
              addresses.count.isMultiple(of: 4),
              let fingerprint = TransferWire.decode(fields[5]), fingerprint.count == 32,
              let packet = TransferWire.decode(fields[6]),
              (28...(28 + TransferWire.payloadLimit)).contains(packet.count)
        else { throw TransferError.invalidResponse }

        let bytes = [UInt8](addresses)
        let hosts = try stride(from: 0, to: bytes.count, by: 4).map { offset in
            let first = bytes[offset]
            let second = bytes[offset + 1]
            guard first == 10 || (first == 172 && (16...31).contains(second))
                    || (first == 192 && second == 168) else {
                throw TransferError.invalidResponse
            }
            return bytes[offset..<(offset + 4)].map(String.init).joined(separator: ".")
        }

        self.token = token
        self.expiresAt = expiresAt
        self.port = port
        self.hosts = hosts
        self.fingerprint = fingerprint
        self.header = Data(fields.dropLast().joined(separator: ".").utf8)
        self.packet = packet
    }

    func validateTime(_ date: Date) throws {
        let now = TransferWire.milliseconds(date)
        guard expiresAt > now else { throw TransferError.expired }
        guard expiresAt <= now + TransferWire.lifetimeMilliseconds + 30_000 else {
            throw TransferError.invalidResponse
        }
    }

    func open(with key: Data) throws -> PasswordPayload {
        guard key.count == 32 else { throw TransferError.invalidResponse }
        do {
            let plaintext = try AES.GCM.open(
                AES.GCM.SealedBox(combined: packet), using: SymmetricKey(data: key), authenticating: header
            )
            return try JSONDecoder().decode(PasswordPayload.self, from: plaintext)
        } catch {
            throw TransferError.invalidResponse
        }
    }
}

struct ReceiveSession {
    let id = UUID()
    let deadline: ContinuousClock.Instant
    var code: String?
    var pending: PasswordPayload?

    init(now: ContinuousClock.Instant) {
        self.deadline = now.advanced(by: TransferWire.lifetime)
        let number = UInt32.random(in: 0..<100_000_000)
        self.code = String(format: "%08u", number)
    }
}
