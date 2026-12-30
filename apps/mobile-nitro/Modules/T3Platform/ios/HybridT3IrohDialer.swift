import Foundation
internal import NitroModules

final class HybridT3IrohDialer: HybridT3IrohDialerSpec, @unchecked Sendable {
  private let proxy = IrohProxy()

  func dial(
    secretKey: String, endpointId: String, relayUrls: [String], relayToken: String?,
    addresses: [String]
  ) throws -> any Promise<Double> {
    guard let key = Data(base64Encoded: secretKey) else {
      throw RuntimeError("This device's iroh key is not valid.")
    }
    let host = IrohHost(
      endpointId: endpointId, relayUrls: relayUrls, relayToken: relayToken, addresses: addresses)
    return .async { [proxy] in
      Double(try await proxy.dial(secretKey: key, host: host))
    }
  }

  func networkChanged() throws {
    Task { [proxy] in await proxy.resumed() }
  }
}
