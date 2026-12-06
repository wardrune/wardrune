import CryptoKit
import Foundation
import Observation
import Security

struct ImportPreview: Equatable {
    let name: String
    let username: String
    let url: String
    let tags: [String]
    /// True when this login replaces a saved entry with the same name and username.
    let replaces: Bool
    /// Bookmarks only; nil for a password.
    var links: [URL]? = nil
}

/// How long the unlocked app may sit untouched in the foreground; matches the TUI's `src/idleLock.ts`.
/// `WARDRUNE_IDLE_LOCK_MS` in the launch environment overrides the 5-minute default.
func idleLockTimeout(environment: [String: String] = ProcessInfo.processInfo.environment) -> Duration {
    guard let ms = environment["WARDRUNE_IDLE_LOCK_MS"].flatMap(Double.init), ms.isFinite, ms > 0 else {
        return .seconds(300)
    }
    return .milliseconds(ms)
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

@MainActor
@Observable
final class MobileVault {
    private var vault: UnlockedVault?
    private var session: ReceiveSession?
    private var unlockAttempt: UUID?
    private var activeLookup: Task<Data, Error>?
    private let load: @Sendable () throws -> UnlockedVault
    private let persist: ([MobileEntry], SymmetricKey) throws -> Void
    private let fetchKey: @Sendable (TransferOffer, String) async throws -> Data

    private(set) var message: String?
    private(set) var importMessage: String?
    var isUnlocked: Bool { vault != nil }
    var isUnlocking: Bool { unlockAttempt != nil }
    /// Hidden list, opened by a long press on Lock. Entries with `fields.secret` live only here.
    private(set) var showingSecret = false
    var entries: [MobileEntry] {
        (vault?.entries ?? []).filter { ($0.fields.secret == true) == showingSecret }
    }
    private(set) var needsNetworkPermission = false
    var sessionID: UUID? { session?.id }
    var code: String? { session?.code }
    var isFetching: Bool { activeLookup != nil }
    var deadline: ContinuousClock.Instant? { session?.deadline }

    var preview: ImportPreview? {
        session?.pending.map {
            ImportPreview(
                name: $0.name, username: $0.username, url: $0.url, tags: $0.tags,
                replaces: match(for: $0) != nil,
                links: $0.isBookmark ? $0.webLinks : nil
            )
        }
    }

    /// Index of the saved entry a received login replaces: same name and username, same list.
    private func match(for fields: PasswordPayload) -> Int? {
        vault?.entries.firstIndex {
            $0.fields.name == fields.name && $0.fields.username == fields.username
                && ($0.fields.secret == true) == (fields.secret == true)
                && $0.fields.isBookmark == fields.isBookmark
        }
    }

    init(store: VaultStore) {
        self.load = {
            let vault = try store.unlock()
            syncAutoFill(vault.entries)
            return vault
        }
        self.persist = {
            try store.save($0, using: $1)
            syncAutoFill($0)
        }
        self.fetchKey = { try await KeyClient.fetch($0, code: $1) }
    }

    init(
        load: @escaping @Sendable () throws -> UnlockedVault,
        fetchKey: @escaping @Sendable (TransferOffer, String) async throws -> Data,
        persist: @escaping ([MobileEntry], SymmetricKey) throws -> Void
    ) {
        self.load = load
        self.persist = persist
        self.fetchKey = fetchKey
    }

    func unlock() async {
        guard vault == nil, unlockAttempt == nil else { return }
        let attempt = UUID()
        unlockAttempt = attempt
        message = nil
        defer {
            if unlockAttempt == attempt { unlockAttempt = nil }
        }
        do {
            let load = self.load
            let unlocked = try await Task.detached { try load() }.value
            guard unlockAttempt == attempt else { return }
            vault = unlocked
        } catch {
            guard unlockAttempt == attempt else { return }
            switch error {
            case VaultStoreError.missingKey:
                message = "This iPhone no longer has the key for its Wardrune vault."
            case VaultStoreError.keychain(errSecUserCanceled):
                break
            case VaultStoreError.keychain:
                message = "Could not access the vault key. Check that your iPhone has a passcode."
            default:
                message = "Could not open the encrypted vault."
            }
        }
    }

    func toggleSecret() {
        guard isUnlocked else { return }
        cancelReceive()
        message = nil
        showingSecret.toggle()
    }

    func lock() {
        showingSecret = false
        unlockAttempt = nil
        vault = nil
        message = nil
        cancelReceive()
    }

    @discardableResult
    func startReceive(now: ContinuousClock.Instant = .now) -> Bool {
        guard isUnlocked else { return false }
        cancelReceive()
        message = nil
        session = ReceiveSession(now: now)
        return true
    }

    func cancelReceive() {
        activeLookup?.cancel()
        activeLookup = nil
        session = nil
        importMessage = nil
        needsNetworkPermission = false
    }

    func expire(now: ContinuousClock.Instant = .now) {
        guard let deadline, now >= deadline else { return }
        cancelReceive()
        message = "Receive session expired. Start a new one to try again."
    }

    func scan(_ text: String) async {
        expire()
        guard isUnlocked, activeLookup == nil, let id = session?.id, let code = session?.code else {
            return
        }
        let offer: TransferOffer
        do {
            offer = try TransferOffer(parsing: text)
            try offer.validateTime(.now)
        } catch TransferError.expired {
            importMessage = "The Mac QR expired. Generate a new QR."
            return
        } catch {
            importMessage = "Scan an active Wardrune password QR."
            return
        }

        importMessage = nil
        needsNetworkPermission = false
        let lookup = Task { try await fetchKey(offer, code) }
        activeLookup = lookup
        defer {
            if session?.id == id { activeLookup = nil }
        }
        do {
            let key = try await lookup.value
            guard session?.id == id else { return }
            expire()
            guard session?.id == id else { return }
            let fields = try offer.open(with: key)
            // Each list takes only its own passwords; the message never hints at the other.
            guard (fields.secret == true) == showingSecret else {
                importMessage = "Scan an active Wardrune password QR."
                return
            }
            session?.pending = fields
            session?.code = nil
        } catch {
            guard session?.id == id else { return }
            switch error {
            case KeyClientError.rejected:
                importMessage = "Check the eight-digit code on the Mac and generate a new QR."
            case KeyClientError.permission:
                importMessage = "Allow Local Network access in Settings, then start a new receive session."
                needsNetworkPermission = true
            case KeyClientError.untrusted, TransferError.invalidResponse:
                importMessage = "Wardrune could not verify this QR. Scan a fresh code from your Mac."
            default:
                importMessage = "Could not reach the Mac. Check that both devices are on the same Wi-Fi network."
            }
        }
    }

    // ponytail: hard delete, no tombstone, so a later transfer of the same password imports fresh.
    func remove(_ id: UUID) {
        guard var vault else { return }
        vault.entries.removeAll { $0.id == id }
        do {
            try persist(vault.entries, vault.key)
            self.vault = vault
            message = nil
        } catch {
            message = "Could not remove this password. Try again."
        }
    }

    func setPinned(_ id: UUID, _ pinned: Bool) {
        guard var vault, let index = vault.entries.firstIndex(where: { $0.id == id }) else { return }
        vault.entries[index].pinned = pinned ? true : nil
        do {
            try persist(vault.entries, vault.key)
            self.vault = vault
            message = nil
        } catch {
            message = "Could not update this password. Try again."
        }
    }

    func save(now: ContinuousClock.Instant = .now) -> Bool {
        expire(now: now)
        guard var vault, let fields = session?.pending else { return false }
        if let index = match(for: fields) {
            vault.entries[index] = MobileEntry(
                id: vault.entries[index].id, fields: fields, pinned: vault.entries[index].pinned
            )
        } else {
            vault.entries.append(MobileEntry(id: UUID(), fields: fields))
        }
        do {
            try persist(vault.entries, vault.key)
            self.vault = vault
            cancelReceive()
            message = nil
            return true
        } catch {
            importMessage = "Could not save this password. Try again before the session expires."
            return false
        }
    }
}
