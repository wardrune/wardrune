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
    /// "bookmark" for a bookmark; nil (every older payload) is a password.
    var kind: String? = nil
    /// Bookmarks only: http(s) URLs, already resolved on the Mac.
    var links: [String]? = nil
    /// Passwords only: a Base32 secret or `otpauth://` URI; nil when the entry has no TOTP.
    var totp: String? = nil
    /// The Mac vault entry's id, sent by Send all; a later Send all updates the entry by it.
    var sourceId: String? = nil

    private enum CodingKeys: String, CodingKey {
        case name, username, password, url, tags, secret, kind, links, totp
        case sourceId = "id"
    }

    var isBookmark: Bool { kind == "bookmark" }
    /// The bookmark's links that open in a browser; anything not http(s) is dropped.
    var webLinks: [URL] {
        (links ?? []).compactMap { link in
            guard let url = URL(string: link), ["http", "https"].contains(url.scheme?.lowercased()) else {
                return nil
            }
            return url
        }
    }
}

/// A saved website as a URL Safari may open, like `asWebUrl` in src/sites.ts:
/// http(s) only, and a bare domain gets `https://`. Any other scheme is nil and stays plain text.
func websiteURL(_ text: String) -> URL? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    // ponytail: any `:` before the first `/` counts as a scheme, so a bare `host:8080` stays text; type `https://` for ports.
    let hasScheme = trimmed.range(of: "^[^/]*:", options: .regularExpression) != nil
    guard !trimmed.isEmpty, let url = URL(string: hasScheme ? trimmed : "https://" + trimmed),
          ["http", "https"].contains(url.scheme?.lowercased()), url.host?.isEmpty == false else {
        return nil
    }
    return url
}

extension PasswordPayload {
    /// Bookmarks carry no username, password or URL; those decode as empty.
    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        name = try values.decode(String.self, forKey: .name)
        username = try values.decodeIfPresent(String.self, forKey: .username) ?? ""
        password = try values.decodeIfPresent(String.self, forKey: .password) ?? ""
        url = try values.decodeIfPresent(String.self, forKey: .url) ?? ""
        tags = try values.decode([String].self, forKey: .tags)
        secret = try values.decodeIfPresent(Bool.self, forKey: .secret)
        kind = try values.decodeIfPresent(String.self, forKey: .kind)
        links = try values.decodeIfPresent([String].self, forKey: .links)
        totp = try values.decodeIfPresent(String.self, forKey: .totp)
        sourceId = try values.decodeIfPresent(String.self, forKey: .sourceId)
        guard kind == nil || isBookmark else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: values, debugDescription: "Unknown kind")
        }
    }
}

enum TransferError: Error {
    case invalidResponse, expired
}

enum TransferWire {
    static let lifetime: Duration = .seconds(120)
    static let lifetimeMilliseconds: Int64 = 120_000
    static let payloadLimit = 512
    static let responseLimit = 900
    /// Send all: the sealed batch after the key on the TLS socket (`BATCH_LIMIT` in src/qrTransfer.ts).
    static let batchLimit = 1_048_576 + 28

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
        guard case .entry(let fields) = try open(with: key, body: Data()) else {
            throw TransferError.invalidResponse
        }
        return fields
    }

    /// `body` is what the Mac wrote after the key: empty for one entry, the sealed batch for Send all.
    func open(with key: Data, body: Data) throws -> TransferContent {
        guard key.count == 32, body.count <= TransferWire.batchLimit else { throw TransferError.invalidResponse }
        let key = SymmetricKey(data: key)
        do {
            let plaintext = try AES.GCM.open(AES.GCM.SealedBox(combined: packet), using: key, authenticating: header)
            guard let offer = try? JSONDecoder().decode(BatchOffer.self, from: plaintext), offer.kind == "batch" else {
                guard body.isEmpty else { throw TransferError.invalidResponse }
                return .entry(try JSONDecoder().decode(PasswordPayload.self, from: plaintext))
            }
            let sealed = try AES.GCM.open(
                AES.GCM.SealedBox(combined: body), using: key, authenticating: Data("WRB1".utf8) + token
            )
            let batch = try JSONDecoder().decode(Batch.self, from: sealed)
            // Send all never carries the hidden vault, and every entry has the id it upserts by.
            guard batch.kind == "batch", batch.entries.count == offer.count,
                  batch.entries.allSatisfy({ $0.secret == nil && $0.sourceId?.isEmpty == false })
            else { throw TransferError.invalidResponse }
            return .batch(batch.entries)
        } catch {
            throw TransferError.invalidResponse
        }
    }
}

enum TransferContent: Equatable {
    case entry(PasswordPayload)
    case batch([PasswordPayload])
}

private struct BatchOffer: Decodable {
    let kind: String
    let count: Int
}

private struct Batch: Decodable {
    let kind: String
    let entries: [PasswordPayload]
}

struct ReceiveSession {
    let id = UUID()
    let deadline: ContinuousClock.Instant
    var code: String?
    var pending: PasswordPayload?
    var pendingBatch: [PasswordPayload]?

    init(now: ContinuousClock.Instant) {
        self.deadline = now.advanced(by: TransferWire.lifetime)
        let number = UInt32.random(in: 0..<100_000_000)
        self.code = String(format: "%08u", number)
    }
}
