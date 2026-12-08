const firebaseConfig = {
  apiKey: "AIzaSyDi-GBx7mC5w6tp5VMB8Z-MuiPJQ9LHNLY",
  authDomain: "vong-call-app.firebaseapp.com",
  projectId: "vong-call-app",
  storageBucket: "vong-call-app.firebasestorage.app",
  messagingSenderId: "337156556228",
  appId: "1:337156556228:android:282655e6ae2aed81b31091"
};

const NODE_FCM_URL = "https://vong-call-app.onrender.com/api/send-call-push";

const rtcConfig = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const storage = firebase.storage ? firebase.storage() : null;

let currentFcmToken = localStorage.getItem("vong_call_fcm_token") || "";
let localStream = null;
let peerConnection = null;
let currentRoomId = null;
let isCallerRole = false;
let activePeerId = "";
let callDocUnsub = null;
let remoteCandidatesUnsub = null;
let incomingCallsUnsub = null;

let isHandRaised = false;
let isMicMuted = false;
let isCameraOff = false;
let isLocalMainView = false;

let activeChatKey = null;
let chatMessagesUnsub = null;
let peerPresenceUnsub = null;
let usersListUnsub = null;
let typingTimeout = null;
let mediaRecorder = null;
let audioChunks = [];
let isRecordingVoice = false;

let photoCamStream = null;
let photoCamFacing = "user";

function setStatus(msg) {
  const el = document.getElementById("statusText");
  if (el) el.textContent = msg;
  console.log("[VongCall]", msg);
}

function updateClock() {
  const now = new Date();
  const el = document.getElementById("liveClock");
  if (el) {
    el.textContent = now.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }
}
setInterval(updateClock, 1000);
updateClock();

function enableScreenCaptureProtection() {
  try {
    if (window.AndroidSecure && typeof window.AndroidSecure.setSecureScreen === "function") {
      window.AndroidSecure.setSecureScreen(true);
    }
  } catch (_) {}

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      document.body.classList.add("privacy-blur");
    } else {
      setTimeout(() => document.body.classList.remove("privacy-blur"), 180);
    }
  });

  window.addEventListener("blur", () => document.body.classList.add("privacy-blur"));
  window.addEventListener("focus", () => document.body.classList.remove("privacy-blur"));

  window.addEventListener("keydown", (e) => {
    if (
      e.key === "PrintScreen" ||
      (e.ctrlKey && e.shiftKey && ["I", "J", "C", "S"].includes(e.key.toUpperCase())) ||
      (e.metaKey && e.shiftKey && ["3", "4", "5", "S"].includes(e.key.toUpperCase()))
    ) {
      document.body.classList.add("privacy-blur");
      setStatus("ປ້ອງກັນການແຄັບ/ບັນທຶກໜ້າຈໍເປີດໃຊ້ງານຢູ່");
      setTimeout(() => document.body.classList.remove("privacy-blur"), 1200);
    }
  });
}
enableScreenCaptureProtection();

function applyChatFullscreenState(isFullscreenChat) {
  const shell = document.getElementById("appShell");
  const chromeTop = document.getElementById("chromeTop");
  const chromeBottom = document.getElementById("chromeBottom");
  const callSection = document.getElementById("callSection");
  const chatMenuSection = document.getElementById("chatMenuSection");
  const chatRoomSection = document.getElementById("chatRoomSection");

  if (shell) shell.classList.toggle("chat-fullscreen-mode", Boolean(isFullscreenChat));
  if (chromeTop) chromeTop.style.display = isFullscreenChat ? "none" : "flex";
  if (chromeBottom) chromeBottom.style.display = isFullscreenChat ? "none" : "flex";
  if (callSection) callSection.style.display = "none";
  if (chatMenuSection) chatMenuSection.style.display = isFullscreenChat ? "none" : "flex";
  if (chatRoomSection) chatRoomSection.style.display = isFullscreenChat ? "flex" : "none";
}

function switchMainTab(tab) {
  const isCall = tab === "call";
  document.getElementById("tabCall").classList.toggle("active", isCall);
  document.getElementById("tabChat").classList.toggle("active", !isCall);

  const shell = document.getElementById("appShell");
  const chromeTop = document.getElementById("chromeTop");
  const chromeBottom = document.getElementById("chromeBottom");
  const callSection = document.getElementById("callSection");
  const chatMenuSection = document.getElementById("chatMenuSection");
  const chatRoomSection = document.getElementById("chatRoomSection");

  if (shell) shell.classList.remove("chat-fullscreen-mode");
  if (chromeTop) chromeTop.style.display = "flex";
  if (chromeBottom) chromeBottom.style.display = "flex";

  if (isCall) {
    callSection.style.display = "block";
    chatMenuSection.style.display = "none";
    chatRoomSection.style.display = "none";
  } else {
    callSection.style.display = "none";
    chatMenuSection.style.display = "flex";
    chatRoomSection.style.display = "none";
    listenUsersList();
  }
}

function openChatMenuDuringCall() {
  switchMainTab("chat");
  setStatus("ເປີດເມນູແຊັດແລ້ວ — ເລືອກຄົນເພື່ອເຂົ້າຫ້ອງແຊັດເຕັມຈໍ");
}

function exitFullscreenChatToMenu() {
  applyChatFullscreenState(false);
  listenUsersList();
}

function swapMainAndPip(ev) {
  if (ev && typeof ev.stopPropagation === "function") {
    ev.stopPropagation();
  }
  isLocalMainView = !isLocalMainView;
  renderVideoStageLayout();
}

function renderVideoStageLayout() {
  const mainBox = document.getElementById("mainVideoBox");
  const pipBox = document.getElementById("pipVideoBox");
  const remoteVideo = document.getElementById("remoteVideo");
  const localVideo = document.getElementById("localVideo");
  const mainLabel = document.getElementById("mainVideoLabel");
  const pipLabel = document.getElementById("pipVideoLabel");
  const remoteHand = document.getElementById("remoteHandBadge");
  const localHand = document.getElementById("localHandBadge");

  if (!mainBox || !pipBox || !remoteVideo || !localVideo) return;

  if (isLocalMainView) {
    mainBox.insertBefore(localVideo, mainLabel);
    mainBox.insertBefore(localHand, mainLabel);
    pipBox.insertBefore(remoteVideo, pipLabel);
    pipBox.insertBefore(remoteHand, pipLabel);
    mainLabel.textContent = "ກ້ອງເຮົາ (ເຕັມຈໍ)";
    pipLabel.textContent = "ປາຍທາງ";
  } else {
    mainBox.insertBefore(remoteVideo, mainLabel);
    mainBox.insertBefore(remoteHand, mainLabel);
    pipBox.insertBefore(localVideo, pipLabel);
    pipBox.insertBefore(localHand, pipLabel);
    mainLabel.textContent = "ປາຍທາງ (ເຕັມຈໍ)";
    pipLabel.textContent = "ກ້ອງເຮົາ";
  }
}

function refreshInCallControlsUI(showBar) {
  const overlay = document.getElementById("inCallControls");
  const preActions = document.getElementById("preCallActions");

  overlay.style.display = showBar ? "grid" : "none";
  preActions.style.display = showBar ? "none" : "flex";

  const handBtn = document.getElementById("raiseHandBtn");
  handBtn.textContent = isHandRaised ? "✋ ລົງມື" : "✋ ຍົກມື";
  handBtn.classList.toggle("active-state", isHandRaised);
  document.getElementById("localHandBadge").style.display = isHandRaised ? "inline-block" : "none";

  const micBtn = document.getElementById("muteMicBtn");
  micBtn.textContent = isMicMuted ? "🔇 ເປີດສຽງ" : "🎤 ປິດສຽງ";
  micBtn.classList.toggle("active-state", isMicMuted);

  const camBtn = document.getElementById("toggleCamBtn");
  camBtn.textContent = isCameraOff ? "🚫 ເປີດກ້ອງ" : "📷 ປິດກ້ອງ";
  camBtn.classList.toggle("active-state", isCameraOff);
}

function updateRemoteHandUI(raised, peerId) {
  const badge = document.getElementById("remoteHandBadge");
  const banner = document.getElementById("peerHandBanner");
  badge.style.display = raised ? "inline-block" : "none";
  if (raised) {
    banner.style.display = "block";
    banner.textContent = `✋ ID ${peerId || activePeerId || "ປາຍທາງ"} ຍົກມື`;
  } else {
    banner.style.display = "none";
    banner.textContent = "";
  }
}

async function toggleRaiseHand() {
  isHandRaised = !isHandRaised;
  refreshInCallControlsUI(true);

  if (currentRoomId) {
    const field = isCallerRole ? "callerHandRaised" : "calleeHandRaised";
    await db.collection("calls").doc(currentRoomId).update({
      [field]: isHandRaised,
      handUpdatedAt: Date.now()
    }).catch(() => {});
  }

  await writeMessage({
    kind: "text",
    text: isHandRaised ? "✋ ຍົກມືໃນສາຍ" : "👇 ລົງມືແລ້ວ"
  }).catch(() => {});

  setStatus(isHandRaised ? "ຍົກມືແລ້ວ" : "ລົງມືແລ້ວ");
}

function toggleMicMute() {
  if (!localStream) {
    setStatus("ຍັງບໍ່ມີສາຍໄມໂຄຣໂຟນ");
    return;
  }
  isMicMuted = !isMicMuted;
  localStream.getAudioTracks().forEach((track) => {
    track.enabled = !isMicMuted;
  });
  refreshInCallControlsUI(true);
  setStatus(isMicMuted ? "ປິດສຽງໄມແລ້ວ" : "ເປີດສຽງໄມແລ້ວ");
}

function toggleCameraVideo() {
  if (!localStream) {
    setStatus("ຍັງບໍ່ມີສາຍກ້ອງ");
    return;
  }
  isCameraOff = !isCameraOff;
  localStream.getVideoTracks().forEach((track) => {
    track.enabled = !isCameraOff;
  });
  refreshInCallControlsUI(true);
  setStatus(isCameraOff ? "ປິດກ້ອງແລ້ວ" : "ເປີດກ້ອງແລ້ວ");
}

function setCallState(inCall) {
  const badge = document.getElementById("callStateBadge");
  if (inCall) {
    badge.textContent = "ກຳລັງລົມສາຍ";
    badge.style.background = "rgba(22, 163, 74, 0.24)";
    badge.style.color = "#86efac";
    badge.style.borderColor = "rgba(22, 163, 74, 0.5)";
  } else {
    badge.textContent = "ນອກສາຍ";
    badge.style.background = "rgba(59, 130, 246, 0.2)";
    badge.style.color = "#93c5fd";
    badge.style.borderColor = "rgba(59, 130, 246, 0.4)";
    isHandRaised = false;
    isMicMuted = false;
    isCameraOff = false;
    isLocalMainView = false;
    renderVideoStageLayout();
    updateRemoteHandUI(false);
  }
  refreshInCallControlsUI(Boolean(inCall));
}

function updateTokenDisplay(token) {
  const el = document.getElementById("tokenInfo");
  if (el) {
    el.textContent = token ? `FCM Token: ${token.slice(0, 28)}...` : "FCM Token: ຍັງບໍ່ມີ token";
  }
}

function getMyIdValue() {
  return (document.getElementById("myId").value || localStorage.getItem("vong_call_my_id") || "").trim();
}

function getTargetIdValue() {
  return (document.getElementById("targetId").value || "").trim();
}

function formatOfflineDuration(lastSeenMs) {
  if (!lastSeenMs) return "ອອບລາຍ (ບໍ່ມີຂໍ້ມູນເວລາ)";
  const diffMs = Math.max(0, Date.now() - Number(lastSeenMs));
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "ອອບລາຍ ບໍ່ຮອດ 1 ນາທີ";
  if (mins < 60) return `ອອບລາຍ ${mins} ນາທີທີ່ຜ່ານມາ`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0
      ? `ອອບລາຍ ${hours} ຊົ່ວໂມງ ${remMins} ນາທີ`
      : `ອອບລາຍ ${hours} ຊົ່ວໂມງທີ່ຜ່ານມາ`;
  }
  const days = Math.floor(hours / 24);
  return `ອອບລາຍ ${days} ມື້ທີ່ຜ່ານມາ`;
}

function listenUsersList() {
  if (usersListUnsub) usersListUnsub();
  usersListUnsub = db.collection("users").limit(50).onSnapshot((snap) => {
    const myId = getMyIdValue();
    const currentTarget = activePeerId || getTargetIdValue();
    const listEl = document.getElementById("contactList");
    if (!listEl) return;
    const items = [];

    snap.forEach((doc) => {
      const u = doc.data();
      const uid = String(u.userId || doc.id);
      if (!uid || uid === myId) return;
      const isOnline = Boolean(u.online) && (Date.now() - Number(u.lastSeen || 0) < 90000);
      items.push({
        uid,
        isOnline,
        lastSeen: u.lastSeen || u.updatedAt || 0
      });
    });

    items.sort((a, b) => Number(b.isOnline) - Number(a.isOnline) || Number(b.lastSeen) - Number(a.lastSeen));

    if (!items.length) {
      listEl.innerHTML = `<div class="chat-empty">ຍັງບໍ່ມີຜູ້ໃຊ້ອື່ນໃນລະບົບ</div>`;
      return;
    }

    listEl.innerHTML = "";
    items.forEach((item) => {
      const div = document.createElement("div");
      div.className = `contact-item ${item.uid === currentTarget ? "active" : ""}`;
      div.onclick = () => selectPersonToChat(item.uid);
      div.innerHTML = `
        <div>
          <div class="contact-name">ID: ${escapeHtml(item.uid)}</div>
          <div class="presence-text ${item.isOnline ? "online-dot" : "offline-dot"}">
            ${item.isOnline ? "● ອອນລາຍຢູ່" : "○ " + formatOfflineDuration(item.lastSeen)}
          </div>
        </div>
        <span class="badge">${item.uid === currentTarget ? "ເລືອກແລ້ວ" : "ເຂົ້າແຊັດ"}</span>
      `;
      listEl.appendChild(div);
    });
  });
}

function selectPersonToChat(peerId) {
  activePeerId = peerId;
  document.getElementById("targetId").value = peerId;
  listenPeerPresence(activePeerId);
  syncChatChannel();
  applyChatFullscreenState(true);
  markMessagesAsRead();
}

function listenPeerPresence(peerId) {
  if (peerPresenceUnsub) {
    peerPresenceUnsub();
    peerPresenceUnsub = null;
  }

  const titleEl = document.getElementById("chatPeerTitle");
  const presEl = document.getElementById("chatPeerPresence");

  if (!peerId) {
    titleEl.textContent = "ຫ້ອງແຊັດ";
    presEl.className = "presence-text offline-dot";
    presEl.textContent = "ຍັງບໍ່ໄດ້ເລືອກຄົນແຊັດ";
    return;
  }

  titleEl.textContent = `ຫ້ອງແຊັດ · ID ${peerId}`;
  peerPresenceUnsub = db.collection("users").doc(peerId).onSnapshot((doc) => {
    if (!doc.exists) {
      presEl.className = "presence-text offline-dot";
      presEl.textContent = "ອອບລາຍ";
      return;
    }
    const d = doc.data();
    const isOnline = Boolean(d.online) && (Date.now() - Number(d.lastSeen || 0) < 90000);
    if (isOnline) {
      presEl.className = "presence-text online-dot";
      presEl.textContent = "● ອອນລາຍຢູ່";
    } else {
      presEl.className = "presence-text offline-dot";
      presEl.textContent = "○ " + formatOfflineDuration(d.lastSeen || d.updatedAt);
    }
  });
}

function resolveChatKey() {
  if (currentRoomId) return `call_${currentRoomId}`;
  const myId = getMyIdValue();
  const peerId = activePeerId || getTargetIdValue();
  if (!myId || !peerId) return null;
  const pair = [myId, peerId].sort();
  return `direct_${pair[0]}_${pair[1]}`;
}

function onIdentityChange() {
  const peerId = getTargetIdValue();
  if (peerId) activePeerId = peerId;
  listenPeerPresence(activePeerId);
  syncChatChannel();
  listenUsersList();
}

async function markMessagesAsRead() {
  const myId = getMyIdValue();
  if (!activeChatKey || !myId || document.hidden) return;

  try {
    const snap = await db.collection("chats")
      .doc(activeChatKey)
      .collection("messages")
      .where("readByPeer", "==", false)
      .limit(50)
      .get();

    const batch = db.batch();
    let count = 0;
    snap.forEach((doc) => {
      const data = doc.data();
      if (data.kind !== "typing_ping" && data.senderId && data.senderId !== myId) {
        batch.update(doc.ref, {
          readByPeer: true,
          readAt: Date.now()
        });
        count++;
      }
    });
    if (count > 0) {
      await batch.commit();
    }
  } catch (_) {}
}

function syncChatChannel() {
  const nextKey = resolveChatKey();
  const peerId = activePeerId || getTargetIdValue();
  listenPeerPresence(peerId);

  if (nextKey === activeChatKey) {
    markMessagesAsRead();
    return;
  }
  if (chatMessagesUnsub) {
    chatMessagesUnsub();
    chatMessagesUnsub = null;
  }

  activeChatKey = nextKey;
  const listEl = document.getElementById("chatMessages");
  const typingEl = document.getElementById("typingIndicator");
  typingEl.textContent = "";

  if (!activeChatKey) {
    listEl.innerHTML = `<div class="chat-empty">ເລືອກຄົນໃນເມນູແຊັດເພື່ອເລີ່ມແຊັດ</div>`;
    return;
  }

  listEl.innerHTML = `<div class="chat-empty">ກຳລັງໂຫຼດຂໍ້ຄວາມ...</div>`;

  chatMessagesUnsub = db.collection("chats")
    .doc(activeChatKey)
    .collection("messages")
    .orderBy("createdAt", "asc")
    .limitToLast(100)
    .onSnapshot((snap) => {
      const myId = getMyIdValue();
      let latestTypingText = "";
      let hasUnreadFromPeer = false;

      if (snap.empty) {
        listEl.innerHTML = `<div class="chat-empty">ຍັງບໍ່ມີຂໍ້ຄວາມ — ສົ່ງຂໍ້ຄວາມ, ຮູບ, ຖ່າຍຮູບ, ສຽງ, ຫຼື ໂລເຄຊັ່ນໄດ້ເລີຍ</div>`;
        return;
      }

      listEl.innerHTML = "";
      snap.forEach((doc) => {
        const m = doc.data();
        if (m.kind === "typing_ping") {
          if (m.senderId !== myId && Date.now() - Number(m.createdAt || 0) < 3500) {
            latestTypingText = `${m.senderId} ກຳລັງພິມ...`;
          }
          return;
        }

        const isMe = m.senderId === myId;
        if (!isMe && !m.readByPeer) {
          hasUnreadFromPeer = true;
        }

        const div = document.createElement("div");
        div.className = `msg ${isMe ? "me" : "other"}`;

        const timeStr = m.createdAt
          ? new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "";

        let bodyHtml = "";
        if (m.kind === "like") {
          bodyHtml = `<div class="msg-like">${escapeHtml(m.text || "👍")}</div>`;
        } else if (m.kind === "sticker") {
          bodyHtml = `<div class="msg-sticker">${escapeHtml(m.text || "😊")}</div>`;
        } else if (m.kind === "image" && m.mediaUrl) {
          bodyHtml = `<div>${escapeHtml(m.text || "ຮູບພາບ")}</div><img src="${escapeAttr(m.mediaUrl)}" alt="image" />`;
        } else if (m.kind === "video" && m.mediaUrl) {
          bodyHtml = `<div>${escapeHtml(m.text || "ວິດີໂອ")}</div><video src="${escapeAttr(m.mediaUrl)}" controls playsinline></video>`;
        } else if (m.kind === "audio" && m.mediaUrl) {
          bodyHtml = `<div>ຂໍ້ຄວາມສຽງ</div><audio src="${escapeAttr(m.mediaUrl)}" controls></audio>`;
        } else if (m.kind === "location" && typeof m.lat === "number" && typeof m.lng === "number") {
          const mapUrl = `https://maps.google.com/?q=${m.lat},${m.lng}`;
          bodyHtml = `<div>📍 ໂລເຄຊັ່ນ: ${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}</div><a href="${escapeAttr(mapUrl)}" target="_blank" style="color:#fde047;font-size:0.8rem;">ເປີດແຜນທີ່</a>`;
        } else if (m.kind === "file") {
          bodyHtml = m.mediaUrl
            ? `<a href="${escapeAttr(m.mediaUrl)}" download="${escapeAttr(m.fileName || "file")}" style="color:#fff;text-decoration:underline;">📎 ${escapeHtml(m.fileName || "ໄຟລ໌")}</a>`
            : `<div>📎 ${escapeHtml(m.fileName || "ໄຟລ໌")} (${escapeHtml(m.text || "")})</div>`;
        } else {
          bodyHtml = `<div>${escapeHtml(m.text || "")}</div>`;
        }

        const readHtml = isMe
          ? `<div class="msg-read-status ${m.readByPeer ? "seen" : ""}">${m.readByPeer ? "✓✓ ອ່ານແລ້ວ" : "✓ ສົ່ງແລ້ວ"}</div>`
          : "";

        div.innerHTML = `
          <div class="msg-meta">${isMe ? "ຂ້ອຍ" : escapeHtml(m.senderId || "ປາຍທາງ")} · ${timeStr}</div>
          ${bodyHtml}
          ${readHtml}
        `;
        listEl.appendChild(div);
      });

      typingEl.textContent = latestTypingText;
      listEl.scrollTop = listEl.scrollHeight;

      if (hasUnreadFromPeer) {
        markMessagesAsRead();
      }
    });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(str) {
  return String(str).replace(/"/g, "&quot;");
}

async function notifyTyping() {
  const myId = getMyIdValue();
  const peerId = activePeerId || getTargetIdValue();
  syncChatChannel();
  if (!activeChatKey || !myId || !peerId) return;

  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => {}, 1500);

  await db.collection("chats")
    .doc(activeChatKey)
    .collection("messages")
    .add({
      kind: "typing_ping",
      senderId: myId,
      receiverId: peerId,
      readByPeer: true,
      createdAt: Date.now()
    }).catch(() => {});
}

async function writeMessage(payload) {
  const myId = getMyIdValue();
  const peerId = activePeerId || getTargetIdValue();
  if (!myId) {
    setStatus("ກະລຸນາປ້ອນ ແລະ ບັນທຶກ ID ຂອງທ່ານກ່ອນ");
    return false;
  }
  if (!currentRoomId && !peerId) {
    setStatus("ກະລຸນາເລືອກຄົນໃນເມນູແຊັດ ຫຼື ປ້ອນ ID ປາຍທາງກ່ອນ");
    return false;
  }
  syncChatChannel();
  if (!activeChatKey) return false;

  await db.collection("chats")
    .doc(activeChatKey)
    .collection("messages")
    .add({
      senderId: myId,
      receiverId: peerId || "",
      roomId: currentRoomId || "",
      readByPeer: false,
      readAt: null,
      createdAt: Date.now(),
      ...payload
    });
  return true;
}

async function sendTextMessage() {
  const inputEl = document.getElementById("chatInput");
  const text = inputEl.value.trim();
  if (!text) return;
  inputEl.value = "";
  await writeMessage({ kind: "text", text });
}

async function sendLikeMessage() {
  await writeMessage({ kind: "like", text: "👍" });
}

async function sendSticker(emoji) {
  await writeMessage({ kind: "sticker", text: emoji });
}

async function sendLocationMessage() {
  if (!navigator.geolocation) {
    setStatus("ອຸປະກອນບໍ່ຮອງຮັບ GPS");
    return;
  }
  setStatus("ກຳລັງດຶງໂລເຄຊັ່ນ...");
  navigator.geolocation.getCurrentPosition(async (pos) => {
    await writeMessage({
      kind: "location",
      lat: pos.coords.latitude,
      lng: pos.coords.longitude
    });
    setStatus("ສົ່ງໂລເຄຊັ່ນແລ້ວ");
  }, (err) => {
    setStatus(`ດຶງໂລເຄຊັ່ນບໍ່ໄດ້: ${err.message}`);
  }, { enableHighAccuracy: true, timeout: 10000 });
}

async function uploadBlobOrFile(blobOrFile, folder, fileName) {
  if (storage) {
    const ref = storage.ref(`chat_media/${folder}/${Date.now()}_${fileName}`);
    await ref.put(blobOrFile);
    return await ref.getDownloadURL();
  }
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blobOrFile);
  });
}

async function startPhotoCameraStream() {
  stopPhotoCameraStream();
  const videoEl = document.getElementById("photoCamVideo");
  photoCamStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: photoCamFacing },
    audio: false
  });
  videoEl.srcObject = photoCamStream;
}

function stopPhotoCameraStream() {
  if (photoCamStream) {
    photoCamStream.getTracks().forEach((t) => t.stop());
    photoCamStream = null;
  }
}

async function openCameraModal() {
  const myId = getMyIdValue();
  const peerId = activePeerId || getTargetIdValue();
  if (!myId || (!currentRoomId && !peerId)) {
    setStatus("ກະລຸນາບັນທຶກ ID ຂອງທ່ານ ແລະ ເລືອກ ID ປາຍທາງກ່ອນເປີດກ້ອງ");
    return;
  }

  try {
    document.getElementById("cameraModal").style.display = "flex";
    await startPhotoCameraStream();
  } catch (err) {
    closeCameraModal();
    setStatus(`ເປີດກ້ອງບໍ່ໄດ້: ${err.message}`);
  }
}

async function switchCameraFacing() {
  photoCamFacing = photoCamFacing === "user" ? "environment" : "user";
  try {
    await startPhotoCameraStream();
  } catch (err) {
    setStatus(`ສະຫຼັບກ້ອງບໍ່ໄດ້: ${err.message}`);
  }
}

function closeCameraModal() {
  stopPhotoCameraStream();
  document.getElementById("cameraModal").style.display = "none";
}

async function captureAndSendPhoto() {
  const videoEl = document.getElementById("photoCamVideo");
  const canvas = document.getElementById("photoCamCanvas");
  if (!videoEl.videoWidth || !videoEl.videoHeight) {
    setStatus("ກ້ອງຍັງບໍ່ພ້ອມ");
    return;
  }

  canvas.width = videoEl.videoWidth;
  canvas.height = videoEl.videoHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

  canvas.toBlob(async (blob) => {
    if (!blob) {
      setStatus("ຖ່າຍຮູບບໍ່ສຳເລັດ");
      return;
    }
    closeCameraModal();
    setStatus("ກຳລັງສົ່ງຮູບທີ່ຖ່າຍ...");
    try {
      const fileName = `camera_${Date.now()}.jpg`;
      const url = await uploadBlobOrFile(blob, "image", fileName);
      await writeMessage({
        kind: "image",
        fileName,
        text: "ຮູບຖ່າຍຈາກກ້ອງ",
        mediaUrl: url
      });
      setStatus("ສົ່ງຮູບຈາກກ້ອງສຳເລັດແລ້ວ");
    } catch (err) {
      setStatus(`ສົ່ງຮູບບໍ່ສຳເລັດ: ${err.message}`);
    }
  }, "image/jpeg", 0.82);
}

async function handleMediaFile(event, kind) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  if (!storage && file.size > 650 * 1024) {
    setStatus("ໄຟລ໌ໃຫຍ່ເກີນໄປສຳລັບໂໝດບໍ່ມີ Storage (ແນະນຳ < 650KB ຫຼື ເປີດ Firebase Storage)");
    return;
  }

  setStatus(`ກຳລັງອັບໂຫຼດ ${file.name}...`);
  try {
    const url = await uploadBlobOrFile(file, kind, file.name);
    await writeMessage({
      kind,
      fileName: file.name,
      text: file.name,
      mediaUrl: url
    });
    setStatus(`ສົ່ງ ${file.name} ສຳເລັດແລ້ວ`);
  } catch (err) {
    setStatus(`ອັບໂຫຼດບໍ່ສຳເລັດ: ${err.message}`);
  }
}

async function toggleVoiceRecording() {
  const btn = document.getElementById("voiceBtn");
  if (!isRecordingVoice) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunks.push(e.data);
      };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunks, { type: "audio/webm" });
        setStatus("ກຳລັງສົ່ງຂໍ້ຄວາມສຽງ...");
        try {
          const url = await uploadBlobOrFile(blob, "audio", "voice.webm");
          await writeMessage({
            kind: "audio",
            fileName: "voice.webm",
            mediaUrl: url
          });
          setStatus("ສົ່ງຂໍ້ຄວາມສຽງແລ້ວ");
        } catch (err) {
          setStatus(`ສົ່ງສຽງບໍ່ສຳເລັດ: ${err.message}`);
        }
      };
      mediaRecorder.start();
      isRecordingVoice = true;
      btn.textContent = "ຢຸດສົ່ງ";
      btn.classList.add("recording");
      setStatus("ກຳລັງບັນທຶກສຽງ... ກົດ 'ຢຸດສົ່ງ' ເພື່ອສົ່ງ");
    } catch (err) {
      setStatus(`ເປີດໄມບັນທຶກສຽງບໍ່ໄດ້: ${err.message}`);
    }
  } else {
    isRecordingVoice = false;
    btn.textContent = "ສຽງ";
    btn.classList.remove("recording");
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
  }
}

window.onNativeFcmToken = function (token) {
  if (!token) return;
  currentFcmToken = token;
  localStorage.setItem("vong_call_fcm_token", token);
  updateTokenDisplay(token);

  const myId = getMyIdValue();
  if (myId) {
    saveUserToFirestore(myId, token);
  }
};

async function saveUserToFirestore(myId, token, isOnline = true) {
  const payload = {
    userId: myId,
    online: Boolean(isOnline),
    lastSeen: Date.now(),
    updatedAt: Date.now()
  };
  if (token) {
    payload.fcmToken = token;
  }
  await db.collection("users").doc(myId).set(payload, { merge: true });
}

setInterval(() => {
  const myId = getMyIdValue();
  if (myId && !document.hidden) {
    saveUserToFirestore(myId, currentFcmToken, true).catch(() => {});
  }
}, 30000);

window.addEventListener("beforeunload", () => {
  stopPhotoCameraStream();
  const myId = getMyIdValue();
  if (myId) {
    db.collection("users").doc(myId).set({
      online: false,
      lastSeen: Date.now()
    }, { merge: true }).catch(() => {});
  }
});

async function saveMyId() {
  const myId = document.getElementById("myId").value.trim();
  if (!myId) {
    setStatus("ກະລຸນາປ້ອນ ID ຂອງທ່ານກ່ອນ");
    return;
  }
  localStorage.setItem("vong_call_my_id", myId);
  const token = currentFcmToken || localStorage.getItem("vong_call_fcm_token") || "";
  await saveUserToFirestore(myId, token, true);
  listenForIncomingCalls(myId);
  listenUsersList();
  syncChatChannel();
  setStatus(`ບັນທຶກ ID "${myId}" ສຳເລັດແລ້ວ (ອອນລາຍພ້ອມໂທ ແລະ ແຊັດ)`);
}

function listenForIncomingCalls(myId) {
  if (incomingCallsUnsub) incomingCallsUnsub();
  incomingCallsUnsub = db.collection("calls")
    .where("targetId", "==", myId)
    .where("status", "==", "ringing")
    .onSnapshot((snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === "added") {
          const callData = change.doc.data();
          const roomId = callData.roomId;
          const callerId = callData.callerId || "ບໍ່ຮູ້ຊື່";
          if (roomId && roomId !== currentRoomId) {
            const accept = confirm(`ມີສາຍໂທເຂົ້າຈາກ ID: ${callerId}\nຕ້ອງການຮັບສາຍບໍ່?`);
            if (accept) {
              joinCallByRoomId(roomId);
            } else {
              db.collection("calls").doc(roomId).update({ status: "rejected" }).catch(() => {});
            }
          }
        }
      });
    });
}

async function ensureLocalMedia() {
  if (localStream) {
    localStream.getAudioTracks().forEach((t) => { t.enabled = !isMicMuted; });
    localStream.getVideoTracks().forEach((t) => { t.enabled = !isCameraOff; });
    return localStream;
  }
  localStream = await navigator.mediaDevices.getUserMedia({
    video: true,
    audio: true
  });
  document.getElementById("localVideo").srcObject = localStream;
  return localStream;
}

function createPeerConnection(roomId, isCaller) {
  if (peerConnection) {
    peerConnection.close();
  }
  const pc = new RTCPeerConnection(rtcConfig);

  if (localStream) {
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream);
    });
  }

  pc.ontrack = (event) => {
    const remoteVideo = document.getElementById("remoteVideo");
    if (event.streams && event.streams[0]) {
      remoteVideo.srcObject = event.streams[0];
    }
  };

  const localCandidatesCol = db.collection("calls").doc(roomId)
    .collection(isCaller ? "callerCandidates" : "calleeCandidates");

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      localCandidatesCol.add(event.candidate.toJSON()).catch((e) => console.error(e));
    }
  };

  pc.onconnectionstatechange = () => {
    setStatus(`ສະຖານະການເຊື່ອມຕໍ່ WebRTC: ${pc.connectionState}`);
    if (pc.connectionState === "connected") {
      setCallState(true);
    } else if (["disconnected", "failed", "closed"].includes(pc.connectionState)) {
      setCallState(false);
    }
  };

  peerConnection = pc;
  return pc;
}

function attachCallRoomListener(callRef, pc, targetLabel) {
  if (callDocUnsub) { callDocUnsub(); callDocUnsub = null; }
  callDocUnsub = callRef.onSnapshot(async (snap) => {
    if (!snap.exists) return;
    const data = snap.data();

    const peerHand = isCallerRole ? Boolean(data.calleeHandRaised) : Boolean(data.callerHandRaised);
    updateRemoteHandUI(peerHand, targetLabel);

    if (isCallerRole && data.answer && !pc.currentRemoteDescription) {
      await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
      setCallState(true);
      setStatus(`ເຊື່ອມຕໍ່ສາຍກັບ ID ${targetLabel} ແລ້ວ`);
    }
    if (data.status === "rejected") {
      setStatus(`ID ${targetLabel} ປະຕິເສດສາຍ`);
      cleanupPeerOnly();
    } else if (data.status === "ended") {
      setStatus("ສາຍຖືກວາງແລ້ວ");
      cleanupPeerOnly();
    }
  });
}

async function startDirectCall() {
  try {
    const callerId = getMyIdValue();
    const targetId = getTargetIdValue();

    if (!callerId) {
      setStatus("ກະລຸນາປ້ອນ ແລະ ບັນທຶກ ID ຂອງທ່ານກ່ອນ");
      return;
    }
    if (!targetId) {
      setStatus("ກະລຸນາປ້ອນ ID ປາຍທາງທີ່ຢາກໂທຫາ");
      return;
    }

    activePeerId = targetId;
    isCallerRole = true;
    localStorage.setItem("vong_call_my_id", callerId);
    await saveUserToFirestore(callerId, currentFcmToken || localStorage.getItem("vong_call_fcm_token") || "", true);

    const targetDoc = await db.collection("users").doc(targetId).get();
    if (!targetDoc.exists) {
      setStatus(`ບໍ່ພົບຜູ້ໃຊ້ ID "${targetId}" ໃນລະບົບ`);
      return;
    }

    const roomId = `call_${callerId}_${targetId}_${Date.now()}`;
    currentRoomId = roomId;
    setCallState(true);
    syncChatChannel();

    setStatus(`ກຳລັງເປີດກ້ອງ/ໄມ ແລະ ໂທຫາ ID ${targetId}...`);
    await ensureLocalMedia();

    const pc = createPeerConnection(roomId, true);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    const callRef = db.collection("calls").doc(roomId);
    await callRef.set({
      roomId,
      callerId,
      callerName: callerId,
      targetId,
      status: "ringing",
      callerHandRaised: false,
      calleeHandRaised: false,
      offer: { type: offer.type, sdp: offer.sdp },
      createdAt: Date.now()
    });

    attachCallRoomListener(callRef, pc, targetId);

    remoteCandidatesUnsub = callRef.collection("calleeCandidates").onSnapshot((snap) => {
      snap.docChanges().forEach(async (change) => {
        if (change.type === "added") {
          await pc.addIceCandidate(new RTCIceCandidate(change.doc.data()));
        }
      });
    });

    const resp = await fetch(NODE_FCM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: targetId,
        callerId,
        callerName: callerId,
        roomId
      })
    });

    const result = await resp.json();
    if (!resp.ok || !result.ok) {
      setStatus(`ສ້າງສາຍແລ້ວ ແຕ່ສົ່ງ FCM ບໍ່ສຳເລັດ: ${result.error || resp.status}`);
    } else {
      setStatus(`ກຳລັງໂທຫາ ID ${targetId} (ສົ່ງ FCM ປຸກແລ້ວ)...`);
    }
  } catch (err) {
    console.error(err);
    setStatus(`ເກີດຂໍ້ຜິດພາດຕອນໂທອອກ: ${err.message}`);
  }
}

async function joinCallByRoomId(roomId) {
  try {
    if (!roomId) return;
    currentRoomId = roomId;
    isCallerRole = false;
    setCallState(true);

    setStatus(`ກຳລັງເຂົ້າສາຍຫ້ອງ ${roomId}...`);
    await ensureLocalMedia();

    const callRef = db.collection("calls").doc(roomId);
    const snap = await callRef.get();

    if (!snap.exists || !snap.data().offer) {
      setStatus("ບໍ່ພົບຂໍ້ມູນສາຍໂທໃນລະບົບ");
      return;
    }

    const callData = snap.data();
    if (callData.callerId) {
      activePeerId = callData.callerId;
      const targetInput = document.getElementById("targetId");
      if (targetInput && !targetInput.value.trim()) {
        targetInput.value = callData.callerId;
      }
    }
    syncChatChannel();

    const pc = createPeerConnection(roomId, false);

    await pc.setRemoteDescription(new RTCSessionDescription(callData.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    await callRef.update({
      status: "accepted",
      answer: { type: answer.type, sdp: answer.sdp },
      answeredAt: Date.now()
    });

    remoteCandidatesUnsub = callRef.collection("callerCandidates").onSnapshot((snapCand) => {
      snapCand.docChanges().forEach(async (change) => {
        if (change.type === "added") {
          await pc.addIceCandidate(new RTCIceCandidate(change.doc.data()));
        }
      });
    });

    attachCallRoomListener(callRef, pc, callData.callerId || activePeerId);

    setStatus("ຮັບສາຍສຳເລັດ — ກຳລັງເຊື່ອມຕໍ່ສຽງ/ພາບ");
  } catch (err) {
    console.error(err);
    setStatus(`ເກີດຂໍ້ຜິດພາດຕອນຮັບສາຍ: ${err.message}`);
  }
}

function manualJoinCurrentInput() {
  const val = getTargetIdValue();
  if (!val) {
    setStatus("ກະລຸນາປ້ອນ roomId ຫຼື ຮັບຜ່ານການແຈ້ງເຕືອນ");
    return;
  }
  joinCallByRoomId(val);
}

function cleanupPeerOnly() {
  if (callDocUnsub) { callDocUnsub(); callDocUnsub = null; }
  if (remoteCandidatesUnsub) { remoteCandidatesUnsub(); remoteCandidatesUnsub = null; }
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  const remoteVideo = document.getElementById("remoteVideo");
  if (remoteVideo) remoteVideo.srcObject = null;
  currentRoomId = null;
  isCallerRole = false;
  setCallState(false);
  syncChatChannel();
}

async function hangUpCall() {
  if (currentRoomId) {
    await db.collection("calls").doc(currentRoomId).update({
      status: "ended",
      endedAt: Date.now()
    }).catch(() => {});
  }
  cleanupPeerOnly();
  setStatus("ວາງສາຍແລ້ວ");
}

window.addEventListener("DOMContentLoaded", () => {
  const savedToken = localStorage.getItem("vong_call_fcm_token") || "";
  currentFcmToken = savedToken;
  updateTokenDisplay(savedToken);

  const savedId = localStorage.getItem("vong_call_my_id") || "";
  if (savedId) {
    document.getElementById("myId").value = savedId;
    saveUserToFirestore(savedId, savedToken, true).catch(() => {});
    listenForIncomingCalls(savedId);
  }

  switchMainTab("call");
  listenUsersList();
  syncChatChannel();

  const params = new URLSearchParams(window.location.search);
  const incomingRoom = params.get("incoming_room_id");
  const autoJoin = params.get("auto_join_call") === "1";

  if (incomingRoom && autoJoin) {
    setTimeout(() => {
      joinCallByRoomId(incomingRoom);
    }, 600);
  }
});
