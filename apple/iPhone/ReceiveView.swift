import SwiftUI
import UIKit

struct ReceiveView: View {
    let vault: MobileVault
    let dismiss: () -> Void
    @State private var scanning = false
    @State private var cameraIssue: CameraIssue?
    @Environment(\.openURL) private var openURL
    @ScaledMetric(relativeTo: .largeTitle) private var codeSize: CGFloat = 40

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if let deadline = vault.deadline {
                        countdown(until: deadline)
                    }
                    if let preview = vault.batchPreview {
                        batchConfirmation(preview)
                    } else if let preview = vault.preview {
                        confirmation(preview)
                    } else if vault.isFetching {
                        HStack(spacing: 12) {
                            ProgressView()
                            Text("Connecting to your Mac…").foregroundStyle(Theme.label)
                        }
                        .card()
                    } else if scanning {
                        scanner
                    } else if let code = vault.code {
                        codeCard(code)
                    }
                    if let message = vault.importMessage {
                        Label(message, systemImage: "exclamationmark.circle")
                            .font(.footnote)
                            .foregroundStyle(Theme.label)
                    }
                    if vault.needsNetworkPermission {
                        Button("Open Settings", action: showSettings)
                            .buttonStyle(SecondaryButtonStyle())
                    }
                }
                .padding(20)
            }
            .navigationTitle("Receive from Mac")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        vault.cancelReceive()
                        dismiss()
                    }
                }
            }
            .wardruneScreen()
        }
        .preferredColorScheme(.dark)
        .tint(Theme.accent)
    }

    private func countdown(until deadline: ContinuousClock.Instant) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let remaining = max(0, ContinuousClock.now.duration(to: deadline).components.seconds + 1)
            HStack {
                Spacer()
                Label(
                    Duration.seconds(remaining).formatted(.time(pattern: .minuteSecond)),
                    systemImage: "timer"
                )
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .foregroundStyle(remaining <= 15 ? Theme.danger : Theme.accent)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Theme.surface, in: .capsule)
                .overlay(Capsule().strokeBorder(Theme.hairline))
                .accessibilityLabel("Expires in \(remaining) seconds")
            }
        }
    }

    private func codeCard(_ code: String) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(title: "Receive code")
                HStack(spacing: 10) {
                    codeGroup(code.prefix(4))
                    codeGroup(code.suffix(4))
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Receive code \(code)")
            }
            VStack(alignment: .leading, spacing: 14) {
                Step(number: 1, text: "On your Mac, open the password or bookmark and choose Send to iPhone, or choose Send all to iPhone from the Vault menu.")
                Step(number: 2, text: "Type this code and press Enter to show the QR.")
                Step(number: 3, text: "Scan the QR before the timer runs out.")
            }
            .card()
            Text("Both devices need to be on the same Wi-Fi network.")
                .font(.footnote)
                .foregroundStyle(Theme.label)
            Button("Scan QR", systemImage: "qrcode.viewfinder") {
                scanning = true
            }
            .buttonStyle(AccentButtonStyle())
        }
    }

    private func codeGroup(_ digits: Substring) -> some View {
        Text(digits)
            .font(.system(size: codeSize, weight: .bold, design: .rounded).monospacedDigit())
            .tracking(4)
            .lineLimit(1)
            .minimumScaleFactor(0.4)
            .foregroundStyle(Theme.accent)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 18)
            .background(Theme.surface, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.hairline))
    }

    private var scanner: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let cameraIssue {
                switch cameraIssue {
                case .denied:
                    Text("Allow camera access in Settings to scan your password.")
                        .card()
                    Button("Open Settings", action: showSettings)
                        .buttonStyle(AccentButtonStyle())
                case .unavailable:
                    Text("The camera is unavailable. Try again on an iPhone with a rear camera.")
                        .card()
                }
            } else {
                Text("Point your iPhone at the password QR on your Mac.")
                    .foregroundStyle(Theme.label)
                CameraScanner(
                    onCode: { text in
                        guard scanning, !vault.isFetching else { return }
                        scanning = false
                        Task { await vault.scan(text) }
                    },
                    onIssue: { cameraIssue = $0 }
                )
                .frame(height: 320)
                .clipShape(.rect(cornerRadius: 20))
                .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Theme.accent, lineWidth: 2))
                .accessibilityLabel("QR scanner camera preview")
            }
            Button("Show receive code") {
                scanning = false
                cameraIssue = nil
            }
            .buttonStyle(SecondaryButtonStyle())
        }
    }

    private func showSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }

    private func batchConfirmation(_ preview: BatchPreview) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                SectionLabel(title: "Ready to sync")
                Text("\(preview.added) new, \(preview.updated) updated")
                    .font(.title2.bold())
            }
            Text("Passwords and bookmarks from your Mac. Saved entries with the same Mac entry are updated; anything else on this iPhone stays.")
                .font(.footnote)
                .foregroundStyle(Theme.label)
            Button("Add", systemImage: "plus") {
                if vault.save() { dismiss() }
            }
            .buttonStyle(AccentButtonStyle())
        }
    }

    private func confirmation(_ preview: ImportPreview) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack(spacing: 14) {
                Monogram(name: preview.name, size: 52)
                VStack(alignment: .leading, spacing: 2) {
                    SectionLabel(title: preview.replaces ? "Ready to replace" : "Ready to add")
                    Text(preview.name)
                        .font(.title2.bold())
                        .lineLimit(2)
                }
            }
            VStack(spacing: 0) {
                if let links = preview.links {
                    AccountFields(username: "", url: "", tags: preview.tags)
                    BookmarkLinks(links: links)
                } else {
                    AccountFields(username: preview.username, url: preview.url, tags: preview.tags, opensWebsite: false)
                    HiddenPasswordRow()
                }
            }
            .card(padding: 0)
            if preview.replaces {
                Text(preview.links == nil
                    ? "Replaces the saved \(preview.name) login for \(preview.username)."
                    : "Replaces the saved \(preview.name) bookmark.")
                    .font(.footnote)
                    .foregroundStyle(Theme.label)
            }
            Button(
                preview.replaces ? "Replace" : "Add",
                systemImage: preview.replaces ? "arrow.triangle.2.circlepath" : "plus"
            ) {
                if vault.save() { dismiss() }
            }
            .buttonStyle(AccentButtonStyle())
        }
    }
}

/// Numbered instruction with an accent badge.
private struct Step: View {
    let number: Int
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text(String(number))
                .font(.footnote.weight(.bold).monospacedDigit())
                .foregroundStyle(Theme.background)
                .frame(width: 22, height: 22)
                .background(Theme.accent, in: .circle)
            Text(text)
                .font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}
