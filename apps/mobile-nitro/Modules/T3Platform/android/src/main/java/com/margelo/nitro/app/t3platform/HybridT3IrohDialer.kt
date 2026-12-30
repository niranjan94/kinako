package com.margelo.nitro.app.t3platform

import android.util.Base64
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import computer.iroh.IrohAndroid

class HybridT3IrohDialer : HybridT3IrohDialerSpec() {
  private val proxy by lazy {
    IrohAndroid.installAndroidContext(AndroidHost.context.applicationContext)
    IrohProxy()
  }

  override fun dial(
    secretKey: String,
    endpointId: String,
    relayUrls: Array<String>,
    relayToken: String?,
    addresses: Array<String>,
  ): Promise<Double> =
    Promise.async {
      proxy.dial(
        Base64.decode(secretKey, Base64.DEFAULT),
        IrohHost(endpointId, relayUrls.toList(), relayToken, addresses.toList()),
      ).toDouble()
    }

  override fun networkChanged() = proxy.networkChanged()

  companion object : HybridT3IrohDialerSpec.Companion {
    override fun constructor() = HybridT3IrohDialer()
  }
}
