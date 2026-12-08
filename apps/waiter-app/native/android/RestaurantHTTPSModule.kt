package `in`.dinedesk.waiter

import com.facebook.react.bridge.*
import com.facebook.react.ReactPackage
import com.facebook.react.uimanager.ViewManager
import java.net.URL
import java.io.ByteArrayOutputStream
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import javax.net.ssl.*

// Trust is supplied only by a QR scanned from the restaurant's POS screen.
// Each request has its own TLS context. Android's global trust remains untouched.
class RestaurantHTTPSModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val executor = Executors.newFixedThreadPool(2)
  override fun getName() = "RestaurantHTTPS"

  @ReactMethod
  fun request(address: String, certificate: String, method: String, headers: ReadableMap, body: String?, promise: Promise) {
    executor.execute {
      var connection: HttpsURLConnection? = null
      try {
        val url = URL(address)
        require(url.protocol == "https" && url.userInfo == null && url.ref == null) { "HTTPS origin required" }
        require(method == "GET" || method == "POST") { "Unsupported method" }
        val pinned = CertificateFactory.getInstance("X.509").generateCertificate(certificate.byteInputStream()) as X509Certificate
        pinned.checkValidity()
        val keyStore = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null); setCertificateEntry("restaurant", pinned) }
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(keyStore) }
        val delegate = factory.trustManagers.filterIsInstance<X509TrustManager>().first()
        val verifier = object : X509TrustManager {
          override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf(pinned)
          override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) { throw CertificateException("Client certificates unsupported") }
          override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
            if (chain.isEmpty() || !MessageDigest.isEqual(chain[0].encoded, pinned.encoded)) throw CertificateException("Restaurant certificate changed. Scan a new POS QR.")
            chain[0].checkValidity()
            delegate.checkServerTrusted(chain, authType)
          }
        }
        val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(verifier), SecureRandom()) }
        connection = url.openConnection() as HttpsURLConnection
        val active = connection!!
        active.sslSocketFactory = tls.socketFactory
        // Keep the platform hostname verifier: the certificate SAN must match.
        active.instanceFollowRedirects = false
        active.connectTimeout = 10000
        active.readTimeout = 10000
        active.requestMethod = method
        val iterator = headers.keySetIterator()
        while (iterator.hasNextKey()) { val key = iterator.nextKey(); active.setRequestProperty(key, headers.getString(key)) }
        if (body != null) { active.doOutput = true; active.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) } }
        val status = active.responseCode
        val stream = if (status >= 400) active.errorStream else active.inputStream
        val bytes = stream?.use { input ->
          val output = ByteArrayOutputStream()
          val buffer = ByteArray(8192)
          var count: Int
          while (input.read(buffer).also { count = it } != -1) {
            require(output.size() + count <= 16 * 1024 * 1024) { "Hub response too large" }
            output.write(buffer, 0, count)
          }
          output.toByteArray()
        } ?: byteArrayOf()
        require(bytes.size <= 16 * 1024 * 1024) { "Hub response too large" }
        val result = Arguments.createMap().apply {
          putInt("status", status)
          putString("contentType", active.contentType ?: "")
          putString("body", String(bytes, Charsets.UTF_8))
        }
        promise.resolve(result)
      } catch (error: Exception) {
        promise.reject("RESTAURANT_HTTPS", "Secure POS connection failed: ${error.message}. Check Wi-Fi and Windows private-network firewall. If the POS identity changed, scan its new QR.", error)
      } finally { connection?.disconnect() }
    }
  }
  override fun invalidate() { executor.shutdownNow(); super.invalidate() }
}

class RestaurantHTTPSPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(RestaurantHTTPSModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
