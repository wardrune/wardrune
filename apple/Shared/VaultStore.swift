import CryptoKit
import Foundation
import LocalAuthentication
import Security

struct MobileEntry: Codable, Identifiable, Equatable {
    let id: UUID
    let fields: PasswordPayload
}

struct UnlockedVault: Sendable {
    let key: SymmetricKey
    var entries: [MobileEntry]
}

enum VaultStoreError: Error {
    case keychain(OSStatus), invalidKey, missingKey, badVault
}

struct VaultStore: Sendable {
    private struct Contents: Codable {
        var version = 1
        let entries: [MobileEntry]
    }

    let directory: URL
    private let service = "com.wardrune.ios.vault"
    private var file: URL { directory.appendingPathComponent("vault.wr") }

    static func local() -> Self {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return Self(directory: base.appendingPathComponent("Wardrune", isDirectory: true))
    }

    func unlock() throws -> UnlockedVault {
        let context = LAContext()
        context.localizedReason = "Unlock your Wardrune passwords."
        let hasVault = FileManager.default.fileExists(atPath: file.path)
        let key: SymmetricKey
        if let data = try existingKey(context: context) {
            guard data.count == 32 else { throw VaultStoreError.invalidKey }
            key = SymmetricKey(data: data)
        } else {
            guard !hasVault else { throw VaultStoreError.missingKey }
            try createKey()
            guard let data = try existingKey(context: context), data.count == 32 else {
                throw VaultStoreError.invalidKey
            }
            key = SymmetricKey(data: data)
        }
        return UnlockedVault(key: key, entries: try load(using: key))
    }

    func load(using key: SymmetricKey) throws -> [MobileEntry] {
        let encrypted: Data
        do {
            encrypted = try Data(contentsOf: file)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return []
        }
        let plain = try AES.GCM.open(try AES.GCM.SealedBox(combined: encrypted), using: key)
        let contents = try JSONDecoder().decode(Contents.self, from: plain)
        guard contents.version == 1 else { throw VaultStoreError.badVault }
        return contents.entries
    }

    func save(_ entries: [MobileEntry], using key: SymmetricKey) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var directory = directory
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        try directory.setResourceValues(attributes)

        let plain = try JSONEncoder().encode(Contents(entries: entries))
        guard let encrypted = try AES.GCM.seal(plain, using: key).combined else {
            throw VaultStoreError.badVault
        }
        #if os(iOS)
        try encrypted.write(to: file, options: [.atomic, .completeFileProtection])
        #else
        try encrypted.write(to: file, options: .atomic)
        #endif
    }

    private var lookup: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "vault-key",
            kSecAttrSynchronizable as String: false
        ]
    }

    private func existingKey(context: LAContext) throws -> Data? {
        var query = lookup
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecUseAuthenticationContext as String] = context
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw VaultStoreError.keychain(status) }
        guard let data = item as? Data else { throw VaultStoreError.invalidKey }
        return data
    }

    private func createKey() throws {
        guard let access = SecAccessControlCreateWithFlags(
            nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, nil
        ) else {
            throw VaultStoreError.invalidKey
        }
        let key = SymmetricKey(size: .bits256)
        var item = lookup
        item[kSecAttrAccessControl as String] = access
        item[kSecValueData as String] = key.withUnsafeBytes { Data($0) }
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess || status == errSecDuplicateItem else {
            throw VaultStoreError.keychain(status)
        }
    }
}
