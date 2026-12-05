import SwiftUI
import UIKit
import UniformTypeIdentifiers

@main
struct WardruneApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var vault = MobileVault(store: .local())
    @State private var path: [UUID] = []
    @State private var receiving = false

    var body: some Scene {
        WindowGroup {
            Group {
                if vault.isUnlocked {
                    NavigationStack(path: $path) {
                        passwords
                            .navigationTitle("Wardrune")
                            .navigationDestination(for: UUID.self) { id in
                                if let entry = vault.entries.first(where: { $0.id == id }) {
                                    PasswordDetail(fields: entry.fields)
                                }
                            }
                            .toolbar {
                                Button("Lock", systemImage: "lock", action: lock)
                            }
                    }
                    .sheet(isPresented: $receiving, onDismiss: vault.cancelReceive) {
                        ReceiveView(vault: vault) { receiving = false }
                            .overlay { privacyCover }
                    }
                } else {
                    VStack(spacing: 16) {
                        Image(systemName: "lock.fill")
                            .font(.largeTitle)
                            .accessibilityHidden(true)
                        Text("Wardrune").font(.largeTitle.bold())
                        Button("Unlock") { Task { await vault.unlock() } }
                            .buttonStyle(.borderedProminent)
                            .disabled(vault.isUnlocking)
                        if let message = vault.message {
                            Text(message).foregroundStyle(.secondary)
                        }
                    }
                    .multilineTextAlignment(.center)
                    .padding()
                }
            }
            .overlay { privacyCover }
            .onChange(of: scenePhase) { _, phase in
                if phase == .background { lock() }
            }
            .onChange(of: vault.sessionID) { _, request in
                if request == nil { receiving = false }
            }
            .task(id: vault.sessionID) {
                guard let deadline = vault.deadline else { return }
                do {
                    try await ContinuousClock().sleep(until: deadline)
                    guard !Task.isCancelled, vault.deadline == deadline else { return }
                    vault.expire()
                } catch is CancellationError {
                    // A closed, finished, or replaced receive session cancels its timer.
                } catch {}
            }
        }
    }

    @ViewBuilder
    private var privacyCover: some View {
        if scenePhase != .active {
            Color(uiColor: .systemBackground)
                .ignoresSafeArea()
        }
    }

    private var passwords: some View {
        List {
            Button("Receive password", systemImage: "qrcode.viewfinder") {
                receiving = vault.startReceive()
            }
            if let message = vault.message {
                Text(message).foregroundStyle(.secondary)
            }
            Section("Passwords") {
                if vault.entries.isEmpty {
                    Text("Passwords you receive from your Mac appear here.")
                        .foregroundStyle(.secondary)
                }
                ForEach(vault.entries.reversed()) { entry in
                    NavigationLink(value: entry.id) {
                        VStack(alignment: .leading) {
                            Text(entry.fields.name)
                            if !entry.fields.username.isEmpty {
                                Text(entry.fields.username)
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        }
    }

    private func lock() {
        receiving = false
        path.removeAll()
        vault.lock()
    }
}

private struct PasswordDetail: View {
    let fields: PasswordPayload
    @State private var copied: String?

    var body: some View {
        Form {
            AccountFields(username: fields.username, url: fields.url, tags: fields.tags)
            LabeledContent("Password", value: "••••••••")
                .accessibilityValue("Hidden")
            Button("Copy password") { copy(fields.password, label: "Password copied for 30 seconds.") }
            if !fields.username.isEmpty {
                Button("Copy username") { copy(fields.username, label: "Username copied for 30 seconds.") }
            }
            if let copied { Text(copied).foregroundStyle(.secondary) }
        }
        .navigationTitle(fields.name)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func copy(_ value: String, label: String) {
        UIPasteboard.general.setItems(
            [[UTType.plainText.identifier: value]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(30)]
        )
        copied = label
    }
}

struct AccountFields: View {
    let username: String
    let url: String
    let tags: [String]

    var body: some View {
        if !username.isEmpty { LabeledContent("Username", value: username) }
        if !url.isEmpty { LabeledContent("Website", value: url) }
        if !tags.isEmpty { LabeledContent("Tags", value: tags.joined(separator: ", ")) }
    }
}
