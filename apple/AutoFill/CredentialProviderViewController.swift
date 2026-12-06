import AuthenticationServices
import SwiftUI

/// Wardrune's AutoFill sheet: unlocks with the app's device-only key (Face ID or passcode),
/// then fills the chosen login. Hidden-list entries never appear here (`autoFillEntries`).
final class CredentialProviderViewController: ASCredentialProviderViewController {
    private lazy var model = AutoFillModel(
        fill: { [weak self] entry in
            self?.extensionContext.completeRequest(
                withSelectedCredential: ASPasswordCredential(user: entry.fields.username, password: entry.fields.password)
            )
        },
        cancel: { [weak self] code in
            self?.extensionContext.cancelRequest(withError: NSError(domain: ASExtensionErrorDomain, code: code.rawValue))
        }
    )

    override func viewDidLoad() {
        super.viewDidLoad()
        let host = UIHostingController(rootView: AutoFillList(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }

    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        model.services = serviceIdentifiers
        model.unlock()
    }

    /// The key always needs Face ID or the passcode, so ask iOS to show the sheet.
    override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
        model.cancel(.userInteractionRequired)
    }

    override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
        model.record = credentialRequest.credentialIdentity.recordIdentifier.flatMap(UUID.init(uuidString:))
        model.unlock()
    }
}

@MainActor
@Observable
final class AutoFillModel {
    var services: [ASCredentialServiceIdentifier] = []
    var record: UUID?
    private(set) var entries: [MobileEntry]?
    private(set) var message: String?
    let fill: (MobileEntry) -> Void
    let cancel: (ASExtensionError.Code) -> Void

    init(fill: @escaping (MobileEntry) -> Void, cancel: @escaping (ASExtensionError.Code) -> Void) {
        self.fill = fill
        self.cancel = cancel
    }

    var suggested: [MobileEntry] { (entries ?? []).filter { autoFillMatches($0, services) } }
    var others: [MobileEntry] { (entries ?? []).filter { !autoFillMatches($0, services) } }

    func unlock() {
        Task {
            do {
                let vault = try await Task.detached { try VaultStore.local().unlock(createKey: false) }.value
                let logins = autoFillEntries(vault.entries)
                if let record {
                    guard let entry = logins.first(where: { $0.id == record }) else {
                        // Removed since iOS last synced; drop the stale suggestion.
                        syncAutoFill(vault.entries)
                        return cancel(.credentialIdentityNotFound)
                    }
                    return fill(entry)
                }
                entries = logins
            } catch VaultStoreError.keychain(errSecUserCanceled) {
                cancel(.userCanceled)
            } catch VaultStoreError.missingKey {
                message = "Open Wardrune on this iPhone and unlock it once to set up AutoFill."
            } catch {
                message = "Could not open the encrypted vault."
            }
        }
    }
}

struct AutoFillList: View {
    let model: AutoFillModel
    @State private var query = ""

    var body: some View {
        NavigationStack {
            Group {
                if let message = model.message {
                    ContentUnavailableView(message, systemImage: "lock.trianglebadge.exclamationmark")
                } else if model.entries == nil {
                    ProgressView()
                } else if model.entries?.isEmpty == true {
                    ContentUnavailableView("No passwords on this iPhone", systemImage: "key")
                } else {
                    List {
                        section("Suggested", model.suggested)
                        section(model.suggested.isEmpty ? "Passwords" : "Other passwords", model.others)
                    }
                    .searchable(text: $query)
                }
            }
            .navigationTitle("Wardrune")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { model.cancel(.userCanceled) }
                }
            }
        }
        .tint(Theme.accent)
    }

    @ViewBuilder
    private func section(_ title: String, _ entries: [MobileEntry]) -> some View {
        let shown = query.isEmpty ? entries : entries.filter {
            $0.fields.name.localizedCaseInsensitiveContains(query)
                || $0.fields.username.localizedCaseInsensitiveContains(query)
                || $0.fields.url.localizedCaseInsensitiveContains(query)
        }
        if !shown.isEmpty {
            Section(title) {
                ForEach(shown) { entry in
                    Button { model.fill(entry) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(entry.fields.name).foregroundStyle(.primary)
                            Text(entry.fields.username).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }
}
