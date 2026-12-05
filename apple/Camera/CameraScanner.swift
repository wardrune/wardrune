import AVFoundation
import SwiftUI
import UIKit

enum CameraIssue {
    case denied, unavailable
}

struct CameraScanner {
    let onCode: (String) -> Void
    let onIssue: (CameraIssue) -> Void

    func makeCoordinator() -> CameraCapture {
        CameraCapture(onCode: onCode, onIssue: onIssue)
    }
}

extension CameraScanner: UIViewRepresentable {
    func makeUIView(context: Context) -> ScannerPreview {
        let view = ScannerPreview()
        view.preview.session = context.coordinator.session
        view.preview.videoGravity = .resizeAspectFill
        context.coordinator.start()
        return view
    }

    func updateUIView(_ uiView: ScannerPreview, context: Context) {}

    static func dismantleUIView(_ uiView: ScannerPreview, coordinator: CameraCapture) {
        coordinator.stop()
        uiView.preview.session = nil
    }
}

final class ScannerPreview: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

    override func layoutSubviews() {
        super.layoutSubviews()
        // The QR detector handles rotations. Align the portrait preview with the device.
        if let connection = preview.connection {
            if #available(iOS 17.0, *), connection.isVideoRotationAngleSupported(90) {
                connection.videoRotationAngle = 90
            }
        }
    }
}
// Capture setup and teardown use one serial queue. The delegate and UI callbacks use main.
final class CameraCapture: NSObject, AVCaptureMetadataOutputObjectsDelegate, @unchecked Sendable {
    let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "com.wardrune.camera")
    private let onCode: (String) -> Void
    private let onIssue: (CameraIssue) -> Void
    private var wantsCapture = false
    private var deliversResults = true

    init(onCode: @escaping (String) -> Void, onIssue: @escaping (CameraIssue) -> Void) {
        self.onCode = onCode
        self.onIssue = onIssue
    }

    func start() {
        queue.async {
            self.wantsCapture = true
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .authorized:
                self.configure()
            case .notDetermined:
                AVCaptureDevice.requestAccess(for: .video) { allowed in
                    self.queue.async {
                        if allowed {
                            self.configure()
                        } else {
                            self.report(.denied)
                        }
                    }
                }
            case .denied, .restricted:
                self.report(.denied)
            @unknown default:
                self.report(.unavailable)
            }
        }
    }

    func stop() {
        deliversResults = false
        queue.async {
            self.wantsCapture = false
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    private func configure() {
        guard wantsCapture else { return }
        let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
        let output = AVCaptureMetadataOutput()
        guard let camera, let input = try? AVCaptureDeviceInput(device: camera),
              session.canAddInput(input)
        else { return report(.unavailable) }

        session.beginConfiguration()
        session.addInput(input)
        guard session.canAddOutput(output) else {
            session.commitConfiguration()
            return report(.unavailable)
        }
        session.addOutput(output)
        guard output.availableMetadataObjectTypes.contains(.qr) else {
            session.commitConfiguration()
            return report(.unavailable)
        }
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
        session.commitConfiguration()
        session.startRunning()
        if !session.isRunning { report(.unavailable) }
    }

    private func report(_ issue: CameraIssue) {
        DispatchQueue.main.async {
            if self.deliversResults { self.onIssue(issue) }
        }
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard deliversResults,
              let code = (metadataObjects.first as? AVMetadataMachineReadableCodeObject)?.stringValue
        else { return }
        onCode(code)
    }
}
