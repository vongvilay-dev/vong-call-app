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
        private const val REQ_RUNTIME_PERMS = 2001
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        requestRuntimePermissionsIfNeeded()
        fetchAndSendFcmToken()
        handleIncomingCallIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        val cachedToken = getSharedPreferences("vong_call_prefs", MODE_PRIVATE)
            .getString("fcm_token", null)
        if (!cachedToken.isNullOrBlank()) {
            sendTokenToWebView(cachedToken)
        } else {
            fetchAndSendFcmToken()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingCallIntent(intent)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_RUNTIME_PERMS) {
            fetchAndSendFcmToken()
        }
    }

    private fun requestRuntimePermissionsIfNeeded() {
        val neededPermissions = mutableListOf<String>()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                neededPermissions.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            neededPermissions.add(Manifest.permission.RECORD_AUDIO)
        }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            != PackageManager.PERMISSION_GRANTED
        ) {
            neededPermissions.add(Manifest.permission.CAMERA)
        }

        if (neededPermissions.isNotEmpty()) {
            ActivityCompat.requestPermissions(
                this,
                neededPermissions.toTypedArray(),
                REQ_RUNTIME_PERMS
            )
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

    private fun escapeJsString(value: String): String {
        return value
            .replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
    }

    private fun sendTokenToWebView(token: String) {
        bridge?.webView?.post {
            val escapedToken = escapeJsString(token)
            val js = """
                (function() {
                  function deliverToken(attemptsLeft) {
                    try {
                      localStorage.setItem('vong_call_fcm_token', '$escapedToken');
                      if (typeof window.onNativeFcmToken === 'function') {
                        window.onNativeFcmToken('$escapedToken');
                        return;
                      }
                      if (attemptsLeft > 0) {
                        setTimeout(function() { deliverToken(attemptsLeft - 1); }, 600);
                      }
                    } catch (err) {
                      console.error('[VongCall] Error passing FCM token:', err);
                    }
                  }
                  deliverToken(5);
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
                val escapedRoomId = escapeJsString(roomId)
                val js = """
                    (function() {
                      function applyCallRoom() {
                        const roomInput = document.getElementById('roomId');
                        if (roomInput) {
                          roomInput.value = '$escapedRoomId';
                        }
                        if ($autoJoin && typeof joinCall === 'function') {
                          joinCall();
                          return true;
                        }
                        return !!roomInput;
                      }
                      if (!applyCallRoom()) {
                        setTimeout(applyCallRoom, 800);
                      }
                    })();
                """.trimIndent()

                bridge?.webView?.evaluateJavascript(js, null)
            }
        }
    }
}
