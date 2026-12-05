import SwiftUI
import UIKit

struct ReceiveView: View {
    let vault: MobileVault
    let dismiss: () -> Void
    @State private var scanning = false
    @State private var cameraIssue: CameraIssue?
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let deadline = vault.deadline {
                        TimelineView(.periodic(from: .now, by: 1)) { _ in
                            let remaining = max(0, ContinuousClock.now.duration(to: deadline).components.seconds + 1)
                            Text("Expires in \(remaining)s")
                                .font(.subheadline.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                    if let preview = vault.preview {
                        confirmation(preview)
                    } else if vault.isFetching {
                        ProgressView("Connecting to your Mac…")
                    } else if scanning {
                        scanner
                    } else if let code = vault.code {
                        Text("Enter this code in Send to iPhone on your Mac.")
                        Text("\(code.prefix(4)) \(code.suffix(4))")
                            .font(.largeTitle.bold().monospacedDigit())
                            .accessibilityLabel("Receive code \(code)")
                        Text("Connect both devices to the same Wi-Fi network.")
                            .foregroundStyle(.secondary)
                        Button("Scan password", systemImage: "qrcode.viewfinder") {
                            scanning = true
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    if let message = vault.importMessage {
                        Text(message).foregroundStyle(.secondary)
                    }
                    if vault.needsNetworkPermission {
                        Button("Open Settings", action: showSettings)
                    }
                }
                .padding()
            }
            .navigationTitle("Receive password")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        vault.cancelReceive()
                        dismiss()
                    }
                }
            }
        }
    }

    private var scanner: some View {
        Group {
            if let cameraIssue {
                switch cameraIssue {
                case .denied:
                    Text("Allow camera access in Settings to scan your password.")
                    Button("Open Settings", action: showSettings)
                case .unavailable:
                    Text("The camera is unavailable. Try again on an iPhone with a rear camera.")
                }
            } else {
                Text("Point your iPhone at the password QR on your Mac.")
                CameraScanner(
                    onCode: { text in
                        guard scanning, !vault.isFetching else { return }
                        scanning = false
                        Task { await vault.scan(text) }
                    },
                    onIssue: { cameraIssue = $0 }
                )
                .frame(height: 280)
                .clipShape(.rect(cornerRadius: 12))
                .accessibilityLabel("QR scanner camera preview")
            }
            Button("Show receive code") {
                scanning = false
                cameraIssue = nil
            }
        }
    }

    private func showSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }

    private func confirmation(_ preview: ImportPreview) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(preview.name).font(.title2.bold())
            AccountFields(username: preview.username, url: preview.url, tags: preview.tags)
            LabeledContent("Password", value: "••••••••")
                .accessibilityValue("Hidden")
            Button("Add") {
                if vault.save() { dismiss() }
            }
            .buttonStyle(.borderedProminent)
        }
    }
}
