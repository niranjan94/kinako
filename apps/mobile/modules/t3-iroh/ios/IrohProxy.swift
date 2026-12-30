import Foundation
import IrohLib
import Network

/// What an `iroh://` address says about reaching one host.
struct IrohHost: Hashable, Sendable {
  let endpointId: String
  let relayUrls: [String]
  let relayToken: String?
  let addresses: [String]
}

struct IrohProxyError: LocalizedError {
  let errorDescription: String?
}

/// Turns iroh hosts into loopback ports. Each host keeps one listener, so its port outlives the
/// iroh connections behind it. The iroh dialer of the desktop and servers is packages/iroh.
actor IrohProxy {
  private var endpoints: [IrohHost: Task<Endpoint, Error>] = [:]
  private var listeners: [IrohHost: Task<IrohListener, Error>] = [:]

  func dial(secretKey: Data, host: IrohHost) async throws -> Int {
    // iOS can take a listening socket from a suspended app, and only a new one works after that.
    if let open = listeners[host], let listener = try? await open.value, listener.isListening {
      return listener.port
    }
    let opening = Task {
      let endpoint = try await self.endpoint(secretKey: secretKey, host: host)
      return try await IrohListener.open(IrohConnections(endpoint: endpoint, host: host))
    }
    listeners[host] = opening
    do {
      return try await opening.value.port
    } catch {
      if listeners[host] == opening { listeners[host] = nil }
      throw error
    }
  }

  /// Makes iroh find its paths again after the app was suspended.
  func resumed() async {
    for endpoint in endpoints.values { try? await endpoint.value.networkChange() }
  }

  // An endpoint has one relay map, and hosts can use different relays.
  private func endpoint(secretKey: Data, host: IrohHost) async throws -> Endpoint {
    // A host lists the relay it is on first; that must not make another endpoint with this key.
    let key = IrohHost(
      endpointId: "", relayUrls: host.relayUrls.sorted(), relayToken: host.relayToken,
      addresses: host.addresses.isEmpty ? [] : ["direct"])
    if let existing = endpoints[key] { return try await existing.value }
    let binding = Task {
      let builder = EndpointBuilder()
      if !host.relayUrls.isEmpty {
        builder.applyMinimal()
        let relays = try RelayMap.fromUrls(urls: host.relayUrls)
        builder.relayMode(
          mode: RelayMode.custom(
            map: host.relayToken.map { relays.withAuthToken(authToken: $0) } ?? relays))
      } else if !host.addresses.isEmpty {
        builder.applyMinimal()
        builder.relayMode(mode: RelayMode.disabled())
      } else {
        builder.applyN0()
      }
      try builder.secretKey(bytes: secretKey)
      return try await builder.bind()
    }
    endpoints[key] = binding
    do {
      return try await binding.value
    } catch {
      endpoints[key] = nil
      throw error
    }
  }
}

/// The current iroh connection to one host, dialed when a request needs it.
actor IrohConnections {
  private static let alpn = Data("kinako/http/1".utf8)
  private static let dialTimeout: UInt64 = 15_000_000_000
  private static let relayStagger: UInt64 = 1_000_000_000
  private static let relaySpread: UInt64 = 1_500_000_000

  private let endpoint: Endpoint
  private let host: IrohHost
  private var open: Task<Connection, Error>?

  init(endpoint: Endpoint, host: IrohHost) {
    self.endpoint = endpoint
    self.host = host
  }

  func current() async throws -> Connection {
    if let open { return try await open.value }
    let endpoint = endpoint
    let host = host
    let dialing = Task { try await Self.connect(endpoint, to: host) }
    open = dialing
    do {
      let connection = try await dialing.value
      Task {
        _ = await connection.closed()
        self.forget(dialing)
      }
      return connection
    } catch {
      forget(dialing)
      throw error
    }
  }

  // The host moves to another of its relays when one goes down, so each joins in turn.
  private static func connect(_ endpoint: Endpoint, to host: IrohHost) async throws -> Connection {
    let relays: [String?] = host.relayUrls.isEmpty ? [nil] : host.relayUrls
    let stagger = min(relayStagger, relaySpread / UInt64(max(1, relays.count - 1)))
    let unanswered = IrohProxyError(errorDescription: "The host did not answer over iroh.")
    return try await withThrowingTaskGroup(of: Connection?.self) { group in
      for (index, relay) in relays.enumerated() {
        group.addTask {
          try await Task.sleep(nanoseconds: UInt64(index) * stagger)
          let target = EndpointAddr(
            id: try EndpointId.fromString(s: host.endpointId), relayUrl: relay,
            addresses: host.addresses)
          return try? await endpoint.connect(addr: target, alpn: alpn)
        }
      }
      group.addTask {
        try await Task.sleep(nanoseconds: dialTimeout)
        throw unanswered
      }
      defer { group.cancelAll() }
      for _ in relays {
        if let connection = try await group.next() ?? nil { return connection }
      }
      throw unanswered
    }
  }

  private func forget(_ dialing: Task<Connection, Error>) {
    if open == dialing { open = nil }
  }
}

/// A loopback listener whose connections each become one iroh stream.
final class IrohListener: @unchecked Sendable {
  private static let queue = DispatchQueue(label: "com.t3tools.iroh.proxy")
  private let listener: NWListener
  private let connections: IrohConnections

  private init(listener: NWListener, connections: IrohConnections) {
    self.listener = listener
    self.connections = connections
  }

  var port: Int { Int(listener.port?.rawValue ?? 0) }

  var isListening: Bool {
    if case .ready = listener.state { return true }
    return false
  }

  static func open(_ connections: IrohConnections) async throws -> IrohListener {
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
    let opened = IrohListener(
      listener: try NWListener(using: parameters), connections: connections)
    opened.listener.newConnectionHandler = { [connections] socket in
      socket.start(queue: queue)
      Task { await relay(socket, over: connections) }
    }
    try await withCheckedThrowingContinuation { (started: CheckedContinuation<Void, Error>) in
      // The handler runs on one queue, so only its first answer resumes the caller.
      var waiting: CheckedContinuation<Void, Error>? = started
      opened.listener.stateUpdateHandler = { [weak listener = opened.listener] state in
        switch state {
        case .ready:
          waiting?.resume()
          waiting = nil
        case .failed(let error):
          waiting?.resume(throwing: error)
          waiting = nil
          listener?.cancel()
        case .cancelled:
          waiting?.resume(throwing: CancellationError())
          waiting = nil
        default:
          break
        }
      }
      opened.listener.start(queue: queue)
    }
    return opened
  }

  private static func relay(_ socket: NWConnection, over connections: IrohConnections) async {
    // Closing the socket is how HTTP learns that the host did not answer.
    defer { socket.cancel() }
    guard let stream = try? await connections.current().openBi() else { return }
    let send = stream.send()
    let receive = stream.recv()
    let upload = Task {
      do {
        while let chunk = try await socket.nextChunk() { try await send.writeAll(buf: chunk) }
        try await send.finish()
      } catch {
        try? await send.reset(errorCode: 0)
      }
    }
    do {
      while true {
        let chunk = try await receive.read(sizeLimit: UInt32(NWConnection.chunkBytes))
        if chunk.isEmpty { break }
        try await socket.write(chunk)
      }
      try await socket.finishWriting()
      await upload.value
    } catch {
      // Ends the read the upload waits in.
      socket.cancel()
      await upload.value
    }
  }
}

extension NWConnection {
  fileprivate static let chunkBytes = 64 * 1024

  /// Nil once the other side has finished sending.
  fileprivate func nextChunk() async throws -> Data? {
    try await withCheckedThrowingContinuation { continuation in
      receive(minimumIncompleteLength: 1, maximumLength: Self.chunkBytes) { data, _, _, error in
        if let data, !data.isEmpty {
          continuation.resume(returning: data)
        } else if let error {
          continuation.resume(throwing: error)
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
  }

  fileprivate func write(_ data: Data) async throws {
    try await transmit(data, context: .defaultMessage, isComplete: false)
  }

  fileprivate func finishWriting() async throws {
    try await transmit(nil, context: .finalMessage, isComplete: true)
  }

  private func transmit(_ data: Data?, context: ContentContext, isComplete: Bool) async throws {
    try await withCheckedThrowingContinuation {
      (continuation: CheckedContinuation<Void, Error>) in
      send(
        content: data, contentContext: context, isComplete: isComplete,
        completion: .contentProcessed { error in
          if let error {
            continuation.resume(throwing: error)
          } else {
            continuation.resume()
          }
        })
    }
  }
}
