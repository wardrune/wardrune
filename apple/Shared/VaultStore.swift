import CryptoKit
import Foundation
import LocalAuthentication
import Security

struct MobileEntry: Codable, Identifiable, Equatable {
    let id: UUID
    let fields: PasswordPayload
    /// Sorts first in the list. iPhone-only: nil (every older vault file) is unpinned.
    var pinned: Bool? = nil
}

/// The list's order and search, like `listedEntries` in src/ui/list.ts: pinned first, then A–Z by name.
/// A query matches part of the name, username, website or a tag, ignoring case and accents.
func listed(_ entries: [MobileEntry], matching query: String = "") -> [MobileEntry] {
    let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return entries
        .filter { entry in
            let fields = entry.fields
            return query.isEmpty || ([fields.name, fields.username, fields.url] + fields.tags)
                .contains { $0.localizedStandardContains(query) }
        }
        .sorted { a, b in
            if (a.pinned == true) != (b.pinned == true) { return a.pinned == true }
            return a.fields.name.localizedStandardCompare(b.fields.name) == .orderedAscending
        }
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
    /// Pre-AutoFill vault folder (the app's own Application Support), moved into `directory` on unlock.
    var legacyDirectory: URL? = nil
    /// Stored in the first `keychain-access-groups` entitlement, shared by the app and its AutoFill extension.
    private let service = "com.wardrune.ios.vault.shared"
    /// Pre-AutoFill key, in the app's own keychain group; copied to `service`, then deleted.
    private let legacyService = "com.wardrune.ios.vault"
    private var file: URL { directory.appendingPathComponent("vault.wr") }

    /// The App Group container shared with the AutoFill extension (`WardruneAppGroup` in Info.plist).
    static func local() -> Self {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Wardrune", isDirectory: true)
        guard let group = Bundle.main.object(forInfoDictionaryKey: "WardruneAppGroup") as? String,
              let shared = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { return Self(directory: base) }
        // Only the app migrates: the extension's own Application Support never held a vault.
        let isApp = Bundle.main.bundleURL.pathExtension == "app"
        return Self(directory: shared.appendingPathComponent("Wardrune", isDirectory: true), legacyDirectory: isApp ? base : nil)
    }

    /// `createKey: false` (the AutoFill extension) never makes a key: only the app sets up or migrates the vault.
    func unlock(createKey create: Bool = true) throws -> UnlockedVault {
        let context = LAContext()
        context.localizedReason = "Unlock your Wardrune passwords."
        var data = try existingKey(service: service, context: context)
        if data == nil, let legacy = try existingKey(service: legacyService, context: context) {
            try add(legacy)
            data = legacy
        }
        if data != nil { try migrateLegacyFile() }
        let hasVault = [file, legacyDirectory?.appendingPathComponent("vault.wr")]
            .contains { $0.map { FileManager.default.fileExists(atPath: $0.path) } ?? false }
        let key: SymmetricKey
        if let data {
            guard data.count == 32 else { throw VaultStoreError.invalidKey }
            key = SymmetricKey(data: data)
        } else {
            guard !hasVault, create else { throw VaultStoreError.missingKey }
            try createKey()
            guard let data = try existingKey(service: service, context: context), data.count == 32 else {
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

    /// Moves the pre-AutoFill vault file into the shared folder, then drops the old key.
    /// Each step is safe to repeat, so an interrupted migration finishes on the next unlock.
    private func migrateLegacyFile() throws {
        guard let legacyDirectory else { return }
        let legacy = legacyDirectory.appendingPathComponent("vault.wr")
        let manager = FileManager.default
        if manager.fileExists(atPath: legacy.path), !manager.fileExists(atPath: file.path) {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            try manager.moveItem(at: legacy, to: file)
        }
        SecItemDelete(lookup(service: legacyService) as CFDictionary)
    }

    private func lookup(service: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "vault-key",
            kSecAttrSynchronizable as String: false
        ]
    }

    private func existingKey(service: String, context: LAContext) throws -> Data? {
        var query = lookup(service: service)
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
        try add(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })
    }

    private func add(_ key: Data) throws {
        guard let access = SecAccessControlCreateWithFlags(
            nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, nil
        ) else {
            throw VaultStoreError.invalidKey
        }
        var item = lookup(service: service)
        item[kSecAttrAccessControl as String] = access
        item[kSecValueData as String] = key
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess || status == errSecDuplicateItem else {
            throw VaultStoreError.keychain(status)
        }
    }
}
