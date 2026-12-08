package com.vongvilay.callapp

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class IncomingCallActivity : AppCompatActivity() {

    private var roomId: String = ""
    private var callerName: String = ""
    private var callerView: TextView? = null
    private var roomView: TextView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableWakeAndShowOnLockScreen()

        callerName = intent.getStringExtra("callerName") ?: "ຜູ້ໂທ"
        roomId = intent.getStringExtra("roomId") ?: ""

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(0xFF0F172A.toInt())
            setPadding(48, 48, 48, 48)
        }

        val titleView = TextView(this).apply {
            text = "ສາຍໂທເຂົ້າ"
            textSize = 18f
            setTextColor(0xFF94A3B8.toInt())
            gravity = Gravity.CENTER
        }

        callerView = TextView(this).apply {
            text = callerName
            textSize = 28f
            setTextColor(0xFFFFFFFF.toInt())
            gravity = Gravity.CENTER
            setPadding(0, 16, 0, 8)
        }

        roomView = TextView(this).apply {
            text = "Room: $roomId"
            textSize = 14f
            setTextColor(0xFF64748B.toInt())
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 64)
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }

        val declineBtn = Button(this).apply {
            text = "ປະຕິເສດ"
            textSize = 16f
            setBackgroundColor(0xFFEF4444.toInt())
            setTextColor(0xFFFFFFFF.toInt())
            setPadding(44, 24, 44, 24)
            setOnClickListener { stopCallAlertAndFinish() }
        }

        val spaceView = TextView(this).apply { width = 48 }

        val acceptBtn = Button(this).apply {
            text = "ຮັບສາຍ"
            textSize = 16f
            setBackgroundColor(0xFF22C55E.toInt())
            setTextColor(0xFF052E16.toInt())
            setPadding(44, 24, 44, 24)
            setOnClickListener { acceptAndOpenMainApp() }
        }

        btnRow.addView(declineBtn)
        btnRow.addView(spaceView)
        btnRow.addView(acceptBtn)

        root.addView(titleView)
        root.addView(callerView)
        root.addView(roomView)
        root.addView(btnRow)

        setContentView(root)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        callerName = intent.getStringExtra("callerName") ?: "ຜູ້ໂທ"
        roomId = intent.getStringExtra("roomId") ?: ""
        callerView?.text = callerName
        roomView?.text = "Room: $roomId"
    }

    private fun enableWakeAndShowOnLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
    }

    private fun acceptAndOpenMainApp() {
        stopRingService()
        val intent = Intent(this, MainActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP
            )
            putExtra("incoming_room_id", roomId)
            putExtra("auto_join_call", true)
        }
        startActivity(intent)
        finish()
    }

    private fun stopCallAlertAndFinish() {
        stopRingService()
        finish()
    }

    private fun stopRingService() {
        val stopIntent = Intent(this, IncomingCallService::class.java).apply {
            action = IncomingCallService.ACTION_STOP_RING
        }
        startService(stopIntent)
    }
}
```[cite: 5]

ຢາກໃຫ້ກວດໄຟລ໌ `.kt` ຕໍ່ໄປ (ເຊັ່ນ `IncomingCallService.kt`, `MainActivity.kt`, ຫຼື `VongFirebaseMessagingService.kt`) ບໍ່?
