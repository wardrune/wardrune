import CryptoKit
import Foundation
import Network
import Security

enum KeyClientError: Error {
    case unreachable, permission, rejected, untrusted
}

enum KeyClient {
    /// The 32-byte key, followed by the sealed batch when the Mac is sending all.
    static func fetch(_ offer: TransferOffer, code: String) async throws -> Data {
        let request = Data("WRK2".utf8) + offer.token + Data(code.utf8)
        var bestError = KeyClientError.unreachable
        for host in offer.hosts {
            try Task.checkCancellation()
            do {
                return try await KeyRequest(host: host, offer: offer, request: request).value()
            } catch KeyClientError.rejected {
                throw KeyClientError.rejected
            } catch KeyClientError.permission {
                throw KeyClientError.permission
            } catch KeyClientError.untrusted {
                bestError = .untrusted
            } catch is CancellationError {
                try Task.checkCancellation()
            } catch {}
        }
        throw bestError
    }
}

private final class KeyRequest: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.wardrune.key-request")
    private let connection: NWConnection
    private let request: Data
    private var completion: CheckedContinuation<Data, Error>?
    private var timeout: DispatchWorkItem?
    private var cancelled = false
    private var sent = false
    private var received = Data()

    init(host: String, offer: TransferOffer, request: Data) {
        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
        let fingerprint = offer.fingerprint
        sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, complete in
            let trust = sec_trust_copy_ref(trust).takeRetainedValue()
            guard let certificate = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first else {
                complete(false)
                return
            }
            let digest = SHA256.hash(data: SecCertificateCopyData(certificate) as Data)
            complete(Data(digest) == fingerprint)
        }, queue)
        self.connection = NWConnection(
            host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: offer.port)!,
            using: NWParameters(tls: tls)
        )
        self.request = request
    }

    func value() async throws -> Data {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                queue.async { [self] in
                    if self.cancelled {
                        continuation.resume(throwing: CancellationError())
                        return
                    }
                    self.completion = continuation
                    self.connection.stateUpdateHandler = { [weak self] state in self?.stateChanged(state) }
                    self.connection.start(queue: self.queue)
                    let deadline = DispatchWorkItem { [weak self] in
                        guard let self else { return }
                        let error: KeyClientError = self.connection.currentPath?.unsatisfiedReason == .localNetworkDenied
                            ? .permission : .unreachable
                        self.finish(.failure(error))
                    }
                    self.timeout = deadline
                    self.queue.asyncAfter(deadline: .now() + 14, execute: deadline)
                }
            }
        } onCancel: {
            self.queue.async {
                self.cancelled = true
                self.finish(.failure(CancellationError()))
            }
        }
    }

    private func stateChanged(_ state: NWConnection.State) {
        switch state {
        case .ready:
            send()
        case .waiting(.tls):
            finish(.failure(KeyClientError.untrusted))
        case .failed(let error):
            if case .tls = error {
                finish(.failure(KeyClientError.untrusted))
            } else {
                finish(.failure(KeyClientError.unreachable))
            }
        case .cancelled:
            finish(.failure(CancellationError()))
        default:
            break
        }
    }

    private func send() {
        guard !sent else { return }
        sent = true
        connection.send(content: request, completion: .contentProcessed { [weak self] error in
            guard let self else { return }
            if let error {
                self.finish(.failure(error))
            } else {
                self.receive()
            }
        })
    }

    /// Reads until the Mac closes: the key, then any batch. A wrong code closes with nothing.
    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            if let data { self.received.append(data) }
            if self.received.count > 32 + TransferWire.batchLimit || error != nil {
                self.finish(.failure(KeyClientError.unreachable))
            } else if isComplete {
                self.finish(self.received.count >= 32 ? .success(self.received) : .failure(KeyClientError.rejected))
            } else {
                self.receive()
            }
        }
    }

    private func finish(_ result: Result<Data, Error>) {
        guard let completion else { return }
        self.completion = nil
        timeout?.cancel()
        timeout = nil
        connection.stateUpdateHandler = nil
        connection.cancel()
        completion.resume(with: result)
    }
}
