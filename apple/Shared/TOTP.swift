import CryptoKit
import Foundation

/// RFC 6238 codes, a port of `src/totp.ts`: a bare Base32 secret or an `otpauth://totp/...` URI.
struct TOTP: Equatable, Sendable {
    enum Algorithm: String, Sendable { case sha1, sha256, sha512 }

    let key: Data
    var digits = 6
    var period = 30
    var algorithm = Algorithm.sha1

    /// Nil when the text is not a usable secret, like `parseTotp`.
    init?(_ input: String) {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.lowercased().hasPrefix("otpauth:") else {
            guard let key = Self.base32(text) else { return nil }
            self.key = key
            return
        }
        guard let url = URLComponents(string: text), url.host?.lowercased() == "totp" else { return nil }
        let query = Dictionary(
            (url.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first }
        )
        guard let key = Self.base32(query["secret"] ?? ""),
              let digits = Int(query["digits"] ?? "6"), (6...10).contains(digits),
              let period = Int(query["period"] ?? "30"), period >= 1,
              let algorithm = Algorithm(rawValue: (query["algorithm"] ?? "SHA1").lowercased())
        else { return nil }
        self.key = key
        self.digits = digits
        self.period = period
        self.algorithm = algorithm
    }

    /// The code at `date` and whole seconds until it changes.
    func code(at date: Date = .now) -> (code: String, secondsLeft: Int) {
        let seconds = Int64(date.timeIntervalSince1970.rounded(.down))
        var counter = UInt64(seconds / Int64(period)).bigEndian
        let message = Data(bytes: &counter, count: 8)
        let symmetric = SymmetricKey(data: key)
        let mac: [UInt8] = switch algorithm {
        case .sha1: Array(HMAC<Insecure.SHA1>.authenticationCode(for: message, using: symmetric))
        case .sha256: Array(HMAC<SHA256>.authenticationCode(for: message, using: symmetric))
        case .sha512: Array(HMAC<SHA512>.authenticationCode(for: message, using: symmetric))
        }
        let offset = Int(mac[mac.count - 1] & 0x0f)
        let binary = mac[offset..<(offset + 4)].reduce(UInt64(0)) { $0 << 8 | UInt64($1) } & 0x7fff_ffff
        var modulus: UInt64 = 1
        for _ in 0..<digits { modulus *= 10 }
        let code = String(binary % modulus)
        return (
            String(repeating: "0", count: digits - code.count) + code,
            period - Int(seconds % Int64(period))
        )
    }

    /// RFC 4648 Base32; spaces, dashes, case and `=` padding are ignored. Nil if invalid.
    static func base32(_ input: String) -> Data? {
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
        var clean = input.uppercased().filter { !$0.isWhitespace && $0 != "-" }
        while clean.hasSuffix("=") { clean.removeLast() }
        var bytes: [UInt8] = []
        var bits = 0
        var value = 0
        for char in clean {
            guard let index = alphabet.firstIndex(of: char) else { return nil }
            value = (value << 5 | index) & 0xffff
            bits += 5
            if bits >= 8 {
                bits -= 8
                bytes.append(UInt8((value >> bits) & 0xff))
            }
        }
        return bytes.isEmpty ? nil : Data(bytes)
    }
}
