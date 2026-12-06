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
                                    PasswordDetail(fields: entry.fields) {
                                        path.removeAll()
                                        vault.remove(id)
                                    }
                                }
                            }
                            .toolbar {
                                ToolbarItem(placement: .primaryAction) { lockButton }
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
                    .swipeActions {
                        Button("Remove", systemImage: "trash", role: .destructive) {
                            vault.remove(entry.id)
                        }
                    }
                }
            }
        }
    }

    /// Tap locks. Holding it for 3 s switches to or from the hidden list (see `MobileVault`).
    private var lockButton: some View {
        Image(systemName: "lock")
            .foregroundStyle(.tint)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
            // Exclusive, so letting go after a completed hold never also counts as a tap.
            .gesture(
                LongPressGesture(minimumDuration: 3)
                    .onEnded { _ in
                        path.removeAll()
                        receiving = false
                        vault.toggleSecret()
                    }
                    .exclusively(before: TapGesture().onEnded(lock))
            )
            .accessibilityLabel("Lock")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { lock() }
    }

    private func lock() {
        receiving = false
        path.removeAll()
        vault.lock()
    }
}

private struct PasswordDetail: View {
    let fields: PasswordPayload
    let remove: () -> Void
    @State private var copied: String?
    @State private var confirmingRemove = false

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
            Button("Remove from iPhone", role: .destructive) { confirmingRemove = true }
        }
        .confirmationDialog(
            "Remove \(fields.name) from this iPhone?",
            isPresented: $confirmingRemove,
            titleVisibility: .visible
        ) {
            Button("Remove", role: .destructive, action: remove)
        } message: {
            Text("It stays on your Mac. You can send it to this iPhone again later.")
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
