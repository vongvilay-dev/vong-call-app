
// 1. Cấu hình Firebase cho dự án vong-call-app (khớp với google-services.json)
const firebaseConfig = {
  apiKey: "AIzaSyDi-GBx7mC5w6tp5VMB8Z-MuiPJQ9LHNLY",
  authDomain: "vong-call-app.firebaseapp.com",
  projectId: "vong-call-app",
  storageBucket: "vong-call-app.firebasestorage.app",
  messagingSenderId: "337156556228",
  appId: "1:337156556228:android:282655e6ae2aed81b31091"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

const rtcConfig = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

let pc = null;
let localStream = null;
let remoteStream = null;
let currentRoomId = null;
let unsubscribeRoom = null;
let unsubscribeCandidates = null;

const myIdInput = document.getElementById("myId");
const roomIdInput = document.getElementById("roomId");
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const statusText = document.getElementById("statusText");

// Tải ID đã lưu trước đó
myIdInput.value = localStorage.getItem("vong_call_user_id") || "";

function setStatus(msg) {
  statusText.textContent = msg;
  console.log("[VongCall]", msg);
}

// Lưu User ID (và chuẩn bị nơi lưu fcmToken khi có từ native)
async function saveUserProfile(fcmToken = null) {
  const userId = myIdInput.value.trim();
  if (!userId) {
    setStatus("Vui lòng nhập ID của bạn trước");
    return;
  }
  localStorage.setItem("vong_call_user_id", userId);

  const payload = {
    userId,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  };
  if (fcmToken) {
    payload.fcmToken = fcmToken;
  }

  await db.collection("users").doc(userId).set(payload, { merge: true });
  setStatus(`Đã lưu người dùng "${userId}" lên Firestore`);
}

// Hàm nhận FCM Token từ Native Android
window.onNativeFcmToken = async function (token) {
  if (!token) return;
  localStorage.setItem("vong_call_fcm_token", token);
  if (myIdInput.value.trim()) {
    await saveUserProfile(token);
  }
};

async function initMedia() {
  if (localStream) return localStream;
  localStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: true // Đổi thành false nếu chỉ muốn gọi thoại
  });
  localVideo.srcObject = localStream;
  return localStream;
}

function createPeerConnection(roomRef, role) {
  remoteStream = new MediaStream();
  remoteVideo.srcObject = remoteStream;

  const peer = new RTCPeerConnection(rtcConfig);

  localStream.getTracks().forEach((track) => {
    peer.addTrack(track, localStream);
  });

  peer.ontrack = (event) => {
    event.streams[0].getTracks().forEach((track) => {
      remoteStream.addTrack(track);
    });
  };

  const candidatesCollection = roomRef.collection(
    role === "caller" ? "callerCandidates" : "calleeCandidates"
  );
  const remoteCandidatesCollection = roomRef.collection(
    role === "caller" ? "calleeCandidates" : "callerCandidates"
  );

  peer.onicecandidate = async (event) => {
    if (event.candidate) {
      await candidatesCollection.add(event.candidate.toJSON());
    }
  };

  peer.onconnectionstatechange = () => {
    setStatus(`Trạng thái kết nối: ${peer.connectionState}`);
  };

  unsubscribeCandidates = remoteCandidatesCollection.onSnapshot((snapshot) => {
    snapshot.docChanges().forEach(async (change) => {
      if (change.type === "added") {
        const candidate = new RTCIceCandidate(change.doc.data());
        await peer.addIceCandidate(candidate);
      }
    });
  });

  return peer;
}

// Gọi đi (tạo Offer)
async function startCall() {
  const roomId = roomIdInput.value.trim() || `room_${Date.now()}`;
  roomIdInput.value = roomId;
  currentRoomId = roomId;

  setStatus("Đang bật camera/microphone...");
  await initMedia();

  const roomRef = db.collection("calls").doc(roomId);
  await roomRef.set({
    callerId: myIdInput.value.trim() || "anonymous",
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    status: "calling"
  });

  pc = createPeerConnection(roomRef, "caller");

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  await roomRef.update({
    offer: { type: offer.type, sdp: offer.sdp }
  });

  setStatus(`Đã tạo phòng "${roomId}" — đang chờ bên kia vào...`);

  unsubscribeRoom = roomRef.onSnapshot(async (snap) => {
    const data = snap.data();
    if (!data) return;

    if (data.answer && !pc.currentRemoteDescription) {
      const answerDesc = new RTCSessionDescription(data.answer);
      await pc.setRemoteDescription(answerDesc);
      setStatus("Bên kia đã trả lời — đang kết nối cuộc gọi...");
    }
  });
}

// Nghe/tham gia cuộc gọi (tạo Answer)
async function joinCall() {
  const roomId = roomIdInput.value.trim();
  if (!roomId) {
    setStatus("Vui lòng nhập mã phòng gọi (Call ID) trước");
    return;
  }
  currentRoomId = roomId;

  const roomRef = db.collection("calls").doc(roomId);
  const snap = await roomRef.get();
  if (!snap.exists || !snap.data().offer) {
    setStatus("Không tìm thấy phòng gọi hoặc chưa có Offer");
    return;
  }

  setStatus("Đang bật camera/microphone...");
  await initMedia();

  pc = createPeerConnection(roomRef, "callee");

  const offerDesc = new RTCSessionDescription(snap.data().offer);
  await pc.setRemoteDescription(offerDesc);

  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);

  await roomRef.update({
    answer: { type: answer.type, sdp: answer.sdp },
    calleeId: myIdInput.value.trim() || "anonymous",
    status: "connected"
  });

  setStatus(`Đã tham gia phòng "${roomId}"`);
}

// Cúp máy và dọn dẹp luồng media
async function hangup() {
  if (unsubscribeRoom) { unsubscribeRoom(); unsubscribeRoom = null; }
  if (unsubscribeCandidates) { unsubscribeCandidates(); unsubscribeCandidates = null; }

  if (pc) {
    pc.close();
    pc = null;
  }

  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }

  localVideo.srcObject = null;
  remoteVideo.srcObject = null;

  if (currentRoomId) {
    await db.collection("calls").doc(currentRoomId).update({ status: "ended" }).catch(() => {});
    currentRoomId = null;
  }

  setStatus("Đã kết thúc cuộc gọi");
}

document.getElementById("saveUserBtn").addEventListener("click", () => saveUserProfile());
document.getElementById("startCallBtn").addEventListener("click", startCall);
document.getElementById("joinCallBtn").addEventListener("click", joinCall);
document.getElementById("hangupBtn").addEventListener("click", hangup);
