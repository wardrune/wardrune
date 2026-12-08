import SwiftUI
import UIKit
import UniformTypeIdentifiers

@main
struct WardruneApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var vault = MobileVault(store: .local())
    @State private var path: [UUID] = []
    @State private var receiving = false
    @State private var confirmingRemoveAll = false
    @State private var lastTouch = ContinuousClock.now
    @State private var query = ""

    var body: some Scene {
        WindowGroup {
            Group {
                if vault.isUnlocked {
                    NavigationStack(path: $path) {
                        passwords
                            .navigationTitle("Wardrune")
                            .navigationBarTitleDisplayMode(.inline)
                            .navigationDestination(for: UUID.self) { id in
                                if let entry = vault.entries.first(where: { $0.id == id }) {
                                    PasswordDetail(
                                        fields: entry.fields, pinned: entry.pinned == true,
                                        togglePin: { vault.setPinned(id, entry.pinned != true) }
                                    ) {
                                        path.removeAll()
                                        vault.remove(id)
                                    }
                                }
                            }
                            .toolbar {
                                ToolbarItem(placement: .principal) { BrandMark() }
                                ToolbarItem(placement: .primaryAction) { lockButton }
                            }
                            .wardruneScreen()
                    }
                    .sheet(isPresented: $receiving, onDismiss: vault.cancelReceive) {
                        ReceiveView(vault: vault) { receiving = false }
                            .overlay { privacyCover }
                    }
                } else {
                    unlockScreen
                }
            }
            .overlay { privacyCover }
            .background(TouchObserver { lastTouch = .now })
            .preferredColorScheme(.dark)
            .tint(Theme.accent)
            .onChange(of: scenePhase) { _, phase in
                if phase == .background { lock() }
            }
            .onChange(of: vault.sessionID) { _, request in
                if request == nil { receiving = false }
                lastTouch = .now
            }
            // A live receive session pauses the idle lock; its end restarts the full timeout.
            .task(id: lastTouch) {
                try? await ContinuousClock().sleep(until: lastTouch + idleLockTimeout())
                guard !Task.isCancelled, vault.isUnlocked, vault.sessionID == nil else { return }
                lock()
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
            ZStack {
                Theme.background
                RuneMark(size: 56)
            }
            .ignoresSafeArea()
        }
    }

    /// The TUI's centered logo card, without the box drawing.
    private var unlockScreen: some View {
        VStack(spacing: 28) {
            VStack(spacing: 14) {
                RuneMark(size: 64)
                    .padding(.bottom, 6)
                Text("WARDRUNE")
                    .font(.title.weight(.black))
                    .tracking(6)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .foregroundStyle(Theme.accent)
                    .accessibilityLabel("Wardrune")
                    .accessibilityAddTraits(.isHeader)
                Text("sealed local vault")
                    .font(.subheadline)
                    .foregroundStyle(Theme.label)
            }
            VStack(spacing: 12) {
                Button {
                    Task { await vault.unlock() }
                } label: {
                    if vault.isUnlocking {
                        ProgressView().tint(Theme.background)
                    } else {
                        Label("Unlock", systemImage: "lock.open.fill")
                    }
                }
                .buttonStyle(AccentButtonStyle())
                .disabled(vault.isUnlocking)
                .accessibilityLabel(vault.isUnlocking ? "Unlocking" : "Unlock")
                if let message = vault.message {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(Theme.label)
                }
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 28)
        .padding(.vertical, 36)
        .card(padding: 0)
        .frame(maxWidth: 380)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.background.ignoresSafeArea())
    }

    private var passwords: some View {
        List {
            Section {
                Button {
                    receiving = vault.startReceive()
                } label: {
                    HStack(spacing: 14) {
                        Image(systemName: "qrcode.viewfinder")
                            .font(.title2.weight(.semibold))
                            .foregroundStyle(Theme.background)
                            .frame(width: 44, height: 44)
                            .background(Theme.accent, in: .rect(cornerRadius: 12))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Receive from Mac")
                                .font(.headline)
                                .foregroundStyle(.primary)
                            Text("Scan it from Wardrune on your Mac")
                                .font(.subheadline)
                                .foregroundStyle(Theme.label)
                        }
                    }
                    .padding(.vertical, 6)
                }
                .listRowBackground(Theme.surface)
                if let message = vault.message {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(Theme.label)
                        .listRowBackground(Theme.surface)
                }
            }
            Section {
                if passwordEntries.isEmpty {
                    VStack(spacing: 10) {
                        RuneMark(size: 28, color: Theme.label.opacity(0.5))
                        Text(query.isEmpty ? "Passwords you receive from your Mac appear here." : "No matching passwords.")
                            .font(.subheadline)
                            .foregroundStyle(Theme.label)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
                    .listRowBackground(Theme.surface)
                }
                ForEach(passwordEntries, content: entryRow)
                    .listRowBackground(Theme.surface)
                    .listRowSeparatorTint(Theme.hairline)
            } header: {
                SectionLabel(
                    title: "Passwords",
                    trailing: passwordEntries.isEmpty ? nil : String(passwordEntries.count)
                )
            }
            if !bookmarkEntries.isEmpty {
                Section {
                    ForEach(bookmarkEntries, content: entryRow)
                        .listRowBackground(Theme.surface)
                        .listRowSeparatorTint(Theme.hairline)
                } header: {
                    SectionLabel(title: "Bookmarks", trailing: String(bookmarkEntries.count))
                }
            }
            if !vault.entries.isEmpty {
                Section {
                    Button("Remove all from this iPhone", role: .destructive) { confirmingRemoveAll = true }
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Theme.surface)
                }
            }
        }
        // No count: it would reveal the hidden list, which this also clears.
        .confirmationDialog(
            "Remove all passwords and bookmarks from this iPhone?",
            isPresented: $confirmingRemoveAll,
            titleVisibility: .visible
        ) {
            Button("Remove all", role: .destructive) {
                path.removeAll()
                vault.removeAll()
            }
        } message: {
            Text("They stay on your Mac. Send all to iPhone puts them back.")
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
    }

    private var passwordEntries: [MobileEntry] { listed(vault.entries, matching: query).filter { !$0.fields.isBookmark } }
    private var bookmarkEntries: [MobileEntry] { listed(vault.entries, matching: query).filter(\.fields.isBookmark) }

    private func entryRow(_ entry: MobileEntry) -> some View {
        NavigationLink(value: entry.id) {
            HStack(spacing: 12) {
                Monogram(name: entry.fields.name)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(entry.fields.name)
                            .font(.body.weight(.medium))
                            .lineLimit(1)
                        if entry.pinned == true {
                            Image(systemName: "pin.fill")
                                .font(.caption)
                                .foregroundStyle(Theme.accent)
                                .accessibilityLabel("Pinned")
                        }
                    }
                    let detail = entry.fields.isBookmark
                        ? entry.fields.webLinks.count == 1 ? "1 link" : "\(entry.fields.webLinks.count) links"
                        : entry.fields.username
                    if !detail.isEmpty {
                        Text(detail)
                            .font(.subheadline)
                            .foregroundStyle(Theme.label)
                            .lineLimit(1)
                    }
                }
            }
            .padding(.vertical, 2)
        }
        .swipeActions {
            Button("Remove", systemImage: "trash", role: .destructive) {
                vault.remove(entry.id)
            }
        }
        .swipeActions(edge: .leading) {
            let pinned = entry.pinned == true
            Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") {
                vault.setPinned(entry.id, !pinned)
            }
            .tint(Theme.accent)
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
                        query = ""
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
        query = ""
        path.removeAll()
        vault.lock()
    }
}

/// Reports every touch in the window, sheets included, without taking part in it.
/// A SwiftUI gesture on the root would swallow taps on List buttons.
private struct TouchObserver: UIViewRepresentable {
    let touched: () -> Void

    func makeUIView(context: Context) -> Anchor { Anchor(Recognizer(touched)) }
    func updateUIView(_ view: Anchor, context: Context) {}

    final class Anchor: UIView {
        let recognizer: Recognizer

        init(_ recognizer: Recognizer) {
            self.recognizer = recognizer
            super.init(frame: .zero)
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func willMove(toWindow newWindow: UIWindow?) {
            window?.removeGestureRecognizer(recognizer)
            newWindow?.addGestureRecognizer(recognizer)
        }
    }

    /// Fails on the first touch, so it never delays or blocks another gesture.
    final class Recognizer: UIGestureRecognizer {
        let touched: () -> Void

        init(_ touched: @escaping () -> Void) {
            self.touched = touched
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesEnded = false
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            touched()
            state = .failed
        }
    }
}

private struct PasswordDetail: View {
    let fields: PasswordPayload
    let pinned: Bool
    let togglePin: () -> Void
    let remove: () -> Void
    @State private var copied: String?
    @State private var copies = 0
    @State private var confirmingRemove = false

    /// Nil for bookmarks, entries without TOTP, or a secret that does not parse.
    private var totp: TOTP? { fields.isBookmark ? nil : fields.totp.flatMap { TOTP($0) } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(spacing: 14) {
                    Monogram(name: fields.name, size: 52)
                    Text(fields.name)
                        .font(.title2.bold())
                        .lineLimit(2)
                }

                VStack(spacing: 0) {
                    AccountFields(username: fields.username, url: fields.url, tags: fields.tags)
                    if fields.isBookmark {
                        BookmarkLinks(links: fields.webLinks)
                    } else {
                        HiddenPasswordRow()
                        if let totp {
                            Hairline()
                            TOTPRow(totp: totp)
                        }
                    }
                }
                .card(padding: 0)

                if !fields.isBookmark {
                    VStack(spacing: 10) {
                        Button("Copy password", systemImage: "doc.on.doc") {
                            copy(fields.password, label: "Password copied · clears in 30s")
                        }
                        .buttonStyle(AccentButtonStyle())
                        if let totp {
                            Button("Copy code", systemImage: "timer") {
                                copy(totp.code().code, label: "Code copied · clears in 30s")
                            }
                            .buttonStyle(SecondaryButtonStyle())
                        }
                        if !fields.username.isEmpty {
                            Button("Copy username", systemImage: "person") {
                                copy(fields.username, label: "Username copied · clears in 30s")
                            }
                            .buttonStyle(SecondaryButtonStyle())
                        }
                    }
                }

                Button("Remove from iPhone", role: .destructive) { confirmingRemove = true }
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .padding(20)
        }
        .overlay(alignment: .bottom) {
            if let copied {
                Toast(text: copied)
                    .padding(.bottom, 24)
                    .allowsHitTesting(false)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: copied)
        .task(id: copies) {
            guard copies > 0 else { return }
            try? await Task.sleep(for: .seconds(2.5))
            if !Task.isCancelled { copied = nil }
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
        .toolbar {
            Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.fill" : "pin", action: togglePin)
        }
        .wardruneScreen()
    }

    private func copy(_ value: String, label: String) {
        UIPasteboard.general.setItems(
            [[UTType.plainText.identifier: value]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(30)]
        )
        copied = label
        copies += 1
        UIAccessibility.post(notification: .announcement, argument: label)
    }
}

/// Username, website, and tags as card rows, each followed by a hairline.
struct AccountFields: View {
    let username: String
    let url: String
    let tags: [String]
    /// False on the receive preview: leaving the app locks it and drops the unsaved entry.
    var opensWebsite = true

    var body: some View {
        if !username.isEmpty {
            FieldRow("Username", text: username)
            Hairline()
        }
        if opensWebsite, let link = websiteURL(url) {
            Link(destination: link) { FieldRow("Website", text: url) }
                .accessibilityHint("Opens in browser")
            Hairline()
        } else if !url.isEmpty {
            FieldRow("Website", text: url)
            Hairline()
        }
        if !tags.isEmpty {
            FieldRow("Tags") {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(Array(tags.enumerated()), id: \.offset) { _, tag in
                            Text(tag)
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(Theme.accent)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(Theme.accent.opacity(0.12), in: .capsule)
                        }
                    }
                }
                .accessibilityLabel(tags.joined(separator: ", "))
            }
            Hairline()
        }
    }
}

/// The live two-factor code with a ring that empties as the period runs out.
struct TOTPRow: View {
    let totp: TOTP

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let (code, secondsLeft) = totp.code(at: context.date)
            FieldRow("Two-factor code") {
                HStack {
                    Text(code.count == 6 ? "\(code.prefix(3)) \(code.suffix(3))" : code)
                        .font(.title3.monospacedDigit().weight(.bold))
                        .foregroundStyle(Theme.accent)
                        .accessibilityLabel(code.map(String.init).joined(separator: " "))
                    Spacer()
                    ZStack {
                        Circle().stroke(Theme.hairline, lineWidth: 3)
                        Circle()
                            .trim(from: 0, to: Double(secondsLeft) / Double(totp.period))
                            .stroke(secondsLeft <= 5 ? Theme.danger : Theme.accent,
                                    style: StrokeStyle(lineWidth: 3, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                        Text("\(secondsLeft)")
                            .font(.caption2.monospacedDigit().weight(.semibold))
                            .foregroundStyle(Theme.label)
                    }
                    .frame(width: 28, height: 28)
                    .accessibilityLabel("\(secondsLeft) seconds left")
                }
            }
        }
    }
}

/// The password is never shown on iPhone, only copied.
struct HiddenPasswordRow: View {
    var body: some View {
        FieldRow("Password") {
            Text("••••••••••")
                .font(.body.weight(.bold))
                .tracking(2)
                .foregroundStyle(Theme.label)
                .accessibilityLabel("Hidden")
        }
    }
}

/// A bookmark's links, unmasked. Each opens in the browser; only http(s) URLs get here.
struct BookmarkLinks: View {
    let links: [URL]

    var body: some View {
        // Not a FieldRow: that combines its children, and each link needs to stay its own button.
        VStack(alignment: .leading, spacing: 4) {
            Text("Links")
                .font(.caption2.weight(.semibold))
                .textCase(.uppercase)
                .tracking(1.2)
                .foregroundStyle(Theme.label)
            if links.isEmpty {
                Text("No links").foregroundStyle(Theme.label)
            }
            ForEach(links, id: \.self) { url in
                Link(destination: url) {
                    Text(url.absoluteString.replacingOccurrences(
                        of: "^https?://", with: "", options: .regularExpression
                    ))
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}

/// One-pixel separator in the theme's hairline color.
private struct Hairline: View {
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Rectangle()
            .fill(Theme.hairline)
            .frame(height: 1 / displayScale)
    }
}
