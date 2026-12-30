import ExpoModulesCore
import Foundation

public final class T3IrohModule: Module {
  private let proxy = IrohProxy()

  public func definition() -> ModuleDefinition {
    Name("T3Iroh")

    AsyncFunction("dial") {
      (
        secretKey: String, endpointId: String, relayUrls: [String], relayToken: String?,
        addresses: [String]
      ) async throws -> Int in
      guard let key = Data(base64Encoded: secretKey) else {
        throw IrohProxyError(errorDescription: "This device's iroh key is not valid.")
      }
      return try await self.proxy.dial(
        secretKey: key,
        host: IrohHost(
          endpointId: endpointId, relayUrls: relayUrls, relayToken: relayToken,
          addresses: addresses))
    }

    OnAppEntersForeground {
      Task { await self.proxy.resumed() }
    }
  }
}
