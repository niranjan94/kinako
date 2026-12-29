package expo.modules.t3iroh

import android.net.ConnectivityManager
import android.net.Network
import android.util.Base64
import computer.iroh.IrohAndroid
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3IrohModule : Module() {
  private val proxy by lazy {
    val context = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
    IrohAndroid.installAndroidContext(context)
    IrohProxy().also { created ->
      context.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(
        object : ConnectivityManager.NetworkCallback() {
          override fun onAvailable(network: Network) = created.networkChanged()

          override fun onLost(network: Network) = created.networkChanged()
        },
      )
    }
  }

  override fun definition() = ModuleDefinition {
    Name("T3Iroh")

    AsyncFunction("dial") Coroutine
      {
          secretKey: String,
          endpointId: String,
          relayUrls: List<String>,
          relayToken: String?,
          addresses: List<String>
        ->
        proxy.dial(
          Base64.decode(secretKey, Base64.DEFAULT),
          IrohHost(endpointId, relayUrls, relayToken, addresses),
        )
      }
  }
}
