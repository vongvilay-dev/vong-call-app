package com.vongvilay.callapp

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.BridgeActivity
import com.google.firebase.messaging.FirebaseMessaging

class MainActivity : BridgeActivity() {

    companion object {
        private const val TAG = "VongCallMainActivity"
        private const val REQ_POST_NOTIFICATIONS = 2001
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        requestNotificationPermissionIfNeeded()
        fetchAndSendFcmToken()
        handleIncomingCallIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        // ສົ່ງ token ທີ່ມີຢູ່ໃນ SharedPreferences ອີກຄັ້ງເມື່ອກັບມາໜ້າແອັບ (ເຜື່ອ WebView ໂຫຼດຊ້າຕອນເປີດຄັ້ງທຳອິດ)
        val cachedToken = getSharedPreferences("vong_call_prefs", MODE_PRIVATE)
            .getString("fcm_token", null)
        if (!cachedToken.isNullOrEmpty()) {
            sendTokenToWebView(cachedToken)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingCallIntent(intent)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_POST_NOTIFICATIONS
                )
            }
        }
    }

    private fun fetchAndSendFcmToken() {
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { token ->
                if (token.isNullOrBlank()) return@addOnSuccessListener

                getSharedPreferences("vong_call_prefs", MODE_PRIVATE)
                    .edit()
                    .putString("fcm_token", token)
                    .apply()

                sendTokenToWebView(token)
            }
            .addOnFailureListener { e ->
                Log.e(TAG, "Failed to fetch FCM token", e)
            }
    }

    private fun sendTokenToWebView(token: String) {
        bridge?.webView?.post {
            val escapedToken = token
                .replace("\\", "\\\\")
                .replace("'", "\\'")
            val js = """
                (function() {
                  try {
                    localStorage.setItem('vong_call_fcm_token', '$escapedToken');
                    if (typeof window.onNativeFcmToken === 'function') {
                      window.onNativeFcmToken('$escapedToken');
                    }
                  } catch (err) {
                    console.error('[VongCall] Error passing FCM token:', err);
                  }
                })();
            """.trimIndent()

            bridge?.webView?.evaluateJavascript(js, null)
        }
    }

    private fun handleIncomingCallIntent(intent: Intent?) {
        val roomId = intent?.getStringExtra("incoming_room_id") ?: return
        val autoJoin = intent.getBooleanExtra("auto_join_call", false)

        if (roomId.isNotEmpty()) {
            bridge?.webView?.post {
                val escapedRoomId = roomId
                    .replace("\\", "\\\\")
                    .replace("'", "\\'")
                val js = """
                    (function() {
                      const roomInput = document.getElementById('roomId');
                      if (roomInput) {
                        roomInput.value = '$escapedRoomId';
                      }
                      if ($autoJoin && typeof joinCall === 'function') {
                        joinCall();
                      }
                    })();
                """.trimIndent()

                bridge?.webView?.evaluateJavascript(js, null)
            }
        }
    }
}
