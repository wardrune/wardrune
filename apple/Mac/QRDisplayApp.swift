import AppKit
import Combine
import SwiftUI

@main
struct QRDisplayApp: App {
    @NSApplicationDelegateAdaptor(DisplayAppDelegate.self) private var delegate
    private let transfer = DisplayTransfer(arguments: CommandLine.arguments)

    var body: some Scene {
        Window("Send to iPhone", id: "transfer") {
            if let transfer {
                TransferWindow(transfer: transfer)
                    .frame(minWidth: 380, idealWidth: 500, minHeight: 420, idealHeight: 560)
            } else {
                Text("Open a password in the Wardrune terminal and choose Send to iPhone.")
                    .padding(32)
            }
        }
        .defaultSize(width: 500, height: 560)
    }
}

final class DisplayAppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

private struct TransferWindow: View {
    let transfer: DisplayTransfer

    var body: some View {
        VStack(spacing: 16) {
            Text("Scan with Wardrune on iPhone").font(.headline)
            transfer.code.frame(maxWidth: 480, maxHeight: 480)
            HStack {
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    let seconds = ContinuousClock.now.duration(to: transfer.deadline).components.seconds
                    Text("Expires in \(max(0, seconds + 1))s")
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("Close") { NSApp.terminate(nil) }
                    .keyboardShortcut(.cancelAction)
            }
        }
        .padding(20)
        .onReceive(Timer.publish(every: 0.1, on: .main, in: .common).autoconnect()) { _ in
            if !transfer.isActive { NSApp.terminate(nil) }
        }
    }
}

private struct DisplayTransfer {
    private struct Response: Decodable {
        let qr: String
        let expiresAt: Int64
    }

    let directory: URL
    let parentPID: pid_t
    let deadline: ContinuousClock.Instant
    let code: QRCode

    init?(arguments: [String]) {
        guard arguments.count == 3, arguments[1].hasPrefix("/"),
              let parentPID = pid_t(arguments[2]), parentPID > 1 else { return nil }

        let directory = URL(fileURLWithPath: arguments[1], isDirectory: true)
        guard directory.lastPathComponent.hasPrefix("wardrune-qr-"),
              let attrs = try? FileManager.default.attributesOfItem(atPath: directory.path),
              attrs[.type] as? FileAttributeType == .typeDirectory,
              (attrs[.ownerAccountID] as? NSNumber)?.uint32Value == getuid(),
              (attrs[.posixPermissions] as? NSNumber)?.intValue == 0o700,
              let file = try? FileHandle(forReadingFrom: directory.appendingPathComponent("response"))
        else { return nil }
        defer { try? file.close() }

        let now = TransferWire.milliseconds(.now)
        guard let data = try? file.read(upToCount: 1_024), data.count < 1_024,
              let response = try? JSONDecoder().decode(Response.self, from: data),
              response.qr.hasPrefix("WRQR2."), response.qr.utf8.count <= TransferWire.responseLimit,
              response.expiresAt > now, response.expiresAt <= now + TransferWire.lifetimeMilliseconds,
              let code = QRCode(response.qr, label: "Encrypted Wardrune password QR code")
        else { return nil }

        self.directory = directory
        self.parentPID = parentPID
        self.deadline = .now.advanced(by: .milliseconds(response.expiresAt - now))
        self.code = code
    }

    var isActive: Bool {
        ContinuousClock.now < deadline
            && kill(parentPID, 0) == 0
            && FileManager.default.fileExists(atPath: directory.path)
    }
}
