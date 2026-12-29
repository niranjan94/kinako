package com.margelo.nitro.app.t3platform

import computer.iroh.Connection
import computer.iroh.Endpoint
import computer.iroh.EndpointAddr
import computer.iroh.EndpointBuilder
import computer.iroh.EndpointId
import computer.iroh.RelayMap
import computer.iroh.RelayMode
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout

private val ALPN = "kinako/http/1".toByteArray()
private const val CHUNK_BYTES = 64 * 1024
private const val DIAL_TIMEOUT_MS = 15_000L

/** What an `iroh://` address says about reaching one host. */
data class IrohHost(
  val endpointId: String,
  val relayUrls: List<String>,
  val relayToken: String?,
  val addresses: List<String>,
)

/**
 * Turns iroh hosts into loopback ports. Each host keeps one listener, so its port outlives the
 * iroh connections behind it. The iroh dialer of the desktop and servers is packages/iroh.
 */
class IrohProxy {
  // Every socket holds a thread while it waits for data.
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(256))
  private val lock = Mutex()
  private val endpoints = HashMap<IrohHost, Endpoint>()
  private val listeners = HashMap<IrohHost, ServerSocket>()

  suspend fun dial(secretKey: ByteArray, host: IrohHost): Int = lock.withLock {
    val open = listeners[host]?.takeUnless { it.isClosed }
    (open ?: listen(endpointFor(secretKey, host), host).also { listeners[host] = it }).localPort
  }

  /** Android does not tell native code that the network changed. */
  fun networkChanged() {
    scope.launch {
      val current = lock.withLock { endpoints.values.toList() }
      for (endpoint in current) endpoint.networkChange()
    }
  }

  // An endpoint has one relay map, and hosts can use different relays.
  private suspend fun endpointFor(secretKey: ByteArray, host: IrohHost): Endpoint {
    val key = IrohHost(
      endpointId = "",
      relayUrls = host.relayUrls,
      relayToken = host.relayToken,
      addresses = if (host.addresses.isEmpty()) emptyList() else listOf("direct"),
    )
    endpoints[key]?.let { return it }
    val builder = EndpointBuilder()
    if (host.relayUrls.isNotEmpty()) {
      builder.applyMinimal()
      val relays = RelayMap.fromUrls(host.relayUrls)
      builder.relayMode(
        RelayMode.custom(host.relayToken?.let { relays.withAuthToken(it) } ?: relays),
      )
    } else if (host.addresses.isNotEmpty()) {
      builder.applyMinimal()
      builder.relayMode(RelayMode.disabled())
    } else {
      builder.applyN0()
    }
    builder.secretKey(secretKey)
    return builder.bind().also { endpoints[key] = it }
  }

  private fun listen(endpoint: Endpoint, host: IrohHost): ServerSocket {
    val target =
      EndpointAddr(EndpointId.fromString(host.endpointId), host.relayUrls.firstOrNull(), host.addresses)
    val connections = Connections(endpoint, target)
    val listener = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    scope.launch {
      while (true) {
        val socket = runCatching { listener.accept() }.getOrNull() ?: break
        launch {
          socket.use {
            try {
              it.tcpNoDelay = true
              relay(it, connections.current())
            } catch (error: CancellationException) {
              throw error
            } catch (_: Exception) {
              // Closing the socket is how HTTP learns that the host did not answer.
            }
          }
        }
      }
      listener.close()
    }
    return listener
  }

  private inner class Connections(private val endpoint: Endpoint, private val target: EndpointAddr) {
    private val dialing = Mutex()
    private var open: Connection? = null

    suspend fun current(): Connection = dialing.withLock {
      open ?: withTimeout(DIAL_TIMEOUT_MS) { endpoint.connect(target, ALPN) }.also { connection ->
        open = connection
        scope.launch {
          connection.closed()
          dialing.withLock { if (open === connection) open = null }
        }
      }
    }
  }

  private suspend fun relay(socket: Socket, connection: Connection) = coroutineScope {
    val stream = connection.openBi()
    val send = stream.send()
    val receive = stream.recv()
    launch {
      val buffer = ByteArray(CHUNK_BYTES)
      val input = socket.getInputStream()
      while (true) {
        val count = runCatching { input.read(buffer) }.getOrDefault(-1)
        if (count < 0) break
        send.writeAll(buffer.copyOf(count))
      }
      send.finish()
    }
    try {
      val output = socket.getOutputStream()
      while (true) {
        val chunk = receive.read(CHUNK_BYTES.toUInt())
        if (chunk.isEmpty()) break
        output.write(chunk)
      }
      socket.shutdownOutput()
    } catch (error: Exception) {
      // Ends the read above, which cancellation cannot interrupt.
      socket.close()
      throw error
    }
  }
}
