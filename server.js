const express = require("express");
const cors = require("cors");
const admin = require("firebase-admin");
const path = require("path");

const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
let serviceAccount;

if (rawServiceAccount) {
  serviceAccount = JSON.parse(rawServiceAccount);
} else {
  serviceAccount = require("./serviceAccountKey.json");
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}

const db = admin.firestore();
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "www")));

app.get("/", (_req, res) => {
  res.json({ ok: true, service: "vong-call-fcm-server" });
});

app.post("/api/send-call-push", async (req, res) => {
  try {
    const { targetUserId, callerId, callerName, roomId } = req.body || {};

    if (!targetUserId || !roomId) {
      return res.status(400).json({
        ok: false,
        error: "Missing targetUserId or roomId"
      });
    }

    const userSnap = await db.collection("users").doc(String(targetUserId)).get();
    if (!userSnap.exists) {
      return res.status(404).json({
        ok: false,
        error: `User ${targetUserId} not found in Firestore`
      });
    }

    const fcmToken = userSnap.data()?.fcmToken;
    if (!fcmToken) {
      return res.status(400).json({
        ok: false,
        error: `User ${targetUserId} has no fcmToken saved`
      });
    }

    const displayCaller = String(callerName || callerId || "ບໍ່ຮູ້ຊື່");

    const message = {
      token: fcmToken,
      notification: {
        title: "Vong Call",
        body: `ມີສາຍໂທເຂົ້າຈາກ ID ${displayCaller}`
      },
      data: {
        type: "incoming_call",
        callerId: String(callerId || ""),
        callerName: displayCaller,
        roomId: String(roomId)
      },
      android: {
        priority: "high",
        ttl: 30000,
        notification: {
          sound: "default",
          channelId: "vong_call_channel"
        }
      }
    };

    const messageId = await admin.messaging().send(message);
    return res.json({ ok: true, messageId });
  } catch (err) {
    console.error("FCM send error:", err);
    return res.status(500).json({
      ok: false,
      error: err.message || "Failed to send FCM message"
    });
  }
});

app.post("/api/cancel-call-push", async (req, res) => {
  try {
    const { targetUserId, roomId } = req.body || {};
    if (!targetUserId || !roomId) {
      return res.status(400).json({ ok: false, error: "Missing targetUserId or roomId" });
    }

    const userSnap = await db.collection("users").doc(String(targetUserId)).get();
    const fcmToken = userSnap.exists ? userSnap.data()?.fcmToken : null;
    if (!fcmToken) {
      return res.json({ ok: true, skipped: true });
    }

    const messageId = await admin.messaging().send({
      token: fcmToken,
      data: {
        type: "cancel_call",
        roomId: String(roomId)
      },
      android: { priority: "high", ttl: 15000 }
    });

    return res.json({ ok: true, messageId });
  } catch (err) {
    console.error("FCM cancel error:", err);
    return res.status(500).json({ ok: false, error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
