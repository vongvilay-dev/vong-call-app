package com.vongvilay.callapp

import android.content.Intent
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class VongFirebaseMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        if (token.isBlank()) return
        getSharedPreferences("vong_call_prefs", MODE_PRIVATE)
            .edit()
            .putString("fcm_token", token)
            .apply()
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)

        val data = remoteMessage.data
        val type = data["type"] ?: return

        when (type) {
            "incoming_call" -> {
                val callerName = data["callerName"] ?: "ຜູ້ໂທ"
                val roomId = data["roomId"] ?: ""

                val serviceIntent = Intent(this, IncomingCallService::class.java).apply {
                    action = IncomingCallService.ACTION_START_RING
                    putExtra("callerName", callerName)
                    putExtra("roomId", roomId)
                }
                ContextCompat.startForegroundService(this, serviceIntent)
            }

            "cancel_call" -> {
                val stopIntent = Intent(this, IncomingCallService::class.java).apply {
                    action = IncomingCallService.ACTION_STOP_RING
                }
                try {
                    startService(stopIntent)
                } catch (_: Exception) {
                    ContextCompat.startForegroundService(this, stopIntent)
                }
            }
        }
    }
}
