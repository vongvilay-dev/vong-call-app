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

const DEVICE_ID_STORAGE_KEY = "vong_call_device_id_v1";
const LOCKED_MY_ID_STORAGE_KEY = "vong_call_locked_my_id_v1";
const CALL_LOGS_STORAGE_KEY = "vong_call_logs_v1";

function getOrCreateDeviceId() {
  let devId = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
  if (!devId) {
    devId = "dev_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, devId);
  }
  return devId;
}

const currentDeviceId = getOrCreateDeviceId();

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
let localFacingMode = "user";
let isCallConnected = false;

let currentCallLogTab = "incoming";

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

function warmupFcmServer() {
  const baseUrl = NODE_FCM_URL.replace(/\/api\/send-call-push.*$/, "");
  fetch(baseUrl, { method: "GET" }).catch(() => {});
}

async function sendCallPushWithTimeout(payload, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(NODE_FCM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const text = await resp.text();
    let result = {};
    try {
      result = text ? JSON.parse(text) : {};
    } catch (_) {
      result = { ok: resp.ok, raw: text };
    }
    return { ok: resp.ok && result.ok !== false, status: resp.status, result };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err.name === "AbortError" ? "ໝົດເວລາລໍຖ້າ Server FCM (ຊ້າ/ກຳລັງຕື່ນ)" : err.message
    };
  } finally {
    clearTimeout(timer);
  }
}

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

function getCallLogs() {
  try {
    const raw = localStorage.getItem(CALL_LOGS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      incoming: Array.isArray(parsed.incoming) ? parsed.incoming : [],
      missed: Array.isArray(parsed.missed) ? parsed.missed : [],
      outgoing: Array.isArray(parsed.outgoing) ? parsed.outgoing : []
    };
  } catch (_) {
    return { incoming: [], missed: [], outgoing: [] };
  }
}

function addCallLogEntry(type, peerId) {
  if (!["incoming", "missed", "outgoing"].includes(type) || !peerId) return;
  const logs = getCallLogs();
  logs[type] = [{ peerId: String(peerId), timestamp: Date.now() }, ...logs[type]].slice(0, 30);
  localStorage.setItem(CALL_LOGS_STORAGE_KEY, JSON.stringify(logs));
  renderCallLogs();
}

function switchCallLogTab(tab) {
  currentCallLogTab = tab;
  document.getElementById("logTabIncoming")?.classList.toggle("active", tab === "incoming");
  document.getElementById("logTabMissed")?.classList.toggle("active", tab === "missed");
  document.getElementById("logTabOutgoing")?.classList.toggle("active", tab === "outgoing");
  renderCallLogs();
}

function renderCallLogs() {
  const listEl = document.getElementById("callLogList");
  if (!listEl) return;
  const logs = getCallLogs();
  const items = logs[currentCallLogTab] || [];

  if (!items.length) {
    const labelMap = {
      incoming: "ຍັງບໍ່ມີສາຍໂທເຂົ້າ",
      missed: "ຍັງບໍ່ມີສາຍບໍ່ໄດ້ຮັບ",
      outgoing: "ຍັງບໍ່ມີປະຫວັດໂທອອກ"
    };
    listEl.innerHTML = `<div class="chat-empty">${labelMap[currentCallLogTab] || "ຍັງບໍ່ມີປະຫວັດສາຍ"}</div>`;
    return;
  }

  const actionLabelMap = {
    incoming: "📞 ສາຍໂທເຂົ້າ",
    missed: "📵 ບໍ່ໄດ້ຮັບ · ໂທກັບ",
    outgoing: "📤 ໂທອອກ"
  };

  listEl.innerHTML = "";
  items.forEach((item) => {
    const div = document.createElement("div");
    div.className = `call-log-item log-${currentCallLogTab}`;
    div.onclick = () => {
      document.getElementById("targetId").value = item.peerId;
      activePeerId = item.peerId;
      onIdentityChange();
      startDirectCall();
    };
    const timeText = item.timestamp
      ? new Date(item.timestamp).toLocaleString([], {
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit"
        })
      : "";
    div.innerHTML = `
      <div>
        <div class="call-log-id">ID: ${escapeHtml(item.peerId)}</div>
        <div class="call-log-meta">${escapeHtml(timeText)}</div>
      </div>
      <span class="call-log-action">${actionLabelMap[currentCallLogTab] || "📞 ໂທ"}</span>
    `;
    listEl.appendChild(div);
  });
}

function lockMyIdInputUI(lockedId) {
  const myIdInput = document.getElementById("myId");
  const saveBtn = document.getElementById("saveMyIdBtn");

  if (myIdInput && lockedId) {
    myIdInput.value = lockedId;
    myIdInput.readOnly = true;
    myIdInput.disabled = true;
    myIdInput.style.opacity = "0.75";
    myIdInput.style.cursor = "not-allowed";
  }
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.style.display = "none";
  }
}

async function initSingleIdDeviceLock() {
  const localLockedId = (
    localStorage.getItem(LOCKED_MY_ID_STORAGE_KEY) ||
    localStorage.getItem("vong_call_my_id") ||
    ""
  ).trim();
  const lockRef = db.collection("device_locks").doc(currentDeviceId);

  try {
    const snap = await lockRef.get();
    if (snap.exists && snap.data().lockedUserId) {
      const boundId = String(snap.data().lockedUserId).trim();
      localStorage.setItem(LOCKED_MY_ID_STORAGE_KEY, boundId);
      localStorage.setItem("vong_call_my_id", boundId);
      lockMyIdInputUI(boundId);
      await saveUserToFirestore(boundId, currentFcmToken || localStorage.getItem("vong_call_fcm_token") || "", true);
      listenForIncomingCalls(boundId);
      listenUsersList();
      syncChatChannel();
      setStatus(`ເຄື່ອງນີ້ຜູກກັບ ID "${boundId}" ແລ້ວ — ບໍ່ສາມາດເພີ່ມ, ລຶບ ຫຼື ແກ້ໄຂໄດ້`);
      return;
    }

    if (localLockedId) {
      await lockRef.set({
        deviceId: currentDeviceId,
        lockedUserId: localLockedId,
        lockedAt: Date.now()
      }, { merge: true });
      lockMyIdInputUI(localLockedId);
      await saveUserToFirestore(localLockedId, currentFcmToken || localStorage.getItem("vong_call_fcm_token") || "", true);
      listenForIncomingCalls(localLockedId);
      listenUsersList();
      syncChatChannel();
      setStatus(`ເຄື່ອງນີ້ຜູກກັບ ID "${localLockedId}" ແລ້ວ — ບໍ່ສາມາດເພີ່ມ, ລຶບ ຫຼື ແກ້ໄຂໄດ້`);
    }
  } catch (_) {
    if (localLockedId) {
      lockMyIdInputUI(localLockedId);
      setStatus(`ເຄື່ອງນີ້ຖືກລັອກ ID "${localLockedId}" ແລ້ວ`);
    }
  }
}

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
    callSection.style.display = "flex";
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

  const facingText = localFacingMode === "environment" ? "ກ້ອງຫຼັງ" : "ກ້ອງໜ້າ";

  if (!isCallConnected) {
    pipBox.style.display = "none";
    mainBox.insertBefore(localVideo, mainLabel);
    mainBox.insertBefore(localHand, mainLabel);
    mainLabel.textContent = `${facingText}ເຮົາ (ລໍຖ້າຮັບສາຍ...)`;
    return;
  }

  pipBox.style.display = "block";
  mainBox.insertBefore(remoteVideo, mainLabel);
  mainBox.insertBefore(remoteHand, mainLabel);
  pipBox.insertBefore(localVideo, pipLabel);
  pipBox.insertBefore(localHand, pipLabel);
  mainLabel.textContent = "ປາຍທາງ (ເຕັມຈໍ)";
  pipLabel.textContent = facingText;
}

function refreshInCallControlsUI(showBar) {
  const overlay = document.getElementById("inCallControls");
  const preActions = document.getElementById("preCallActions");

  if (overlay) {
    overlay.style.display = showBar ? "grid" : "none";
  }
  if (preActions) {
    preActions.style.display = showBar ? "none" : "flex";
  }

  const handBtn = document.getElementById("raiseHandBtn");
  if (handBtn) {
    handBtn.textContent = isHandRaised ? "✋ ລົງມື" : "✋ ຍົກມື";
    handBtn.classList.toggle("active-state", isHandRaised);
  }
  const localHand = document.getElementById("localHandBadge");
  if (localHand) {
    localHand.style.display = isHandRaised ? "inline-block" : "none";
  }

  const micBtn = document.getElementById("muteMicBtn");
  if (micBtn) {
    micBtn.textContent = isMicMuted ? "🔇 ເປີດສຽງ" : "🎤 ປິດສຽງ";
    micBtn.classList.toggle("active-state", isMicMuted);
  }

  const camBtn = document.getElementById("toggleCamBtn");
  if (camBtn) {
    camBtn.textContent = isCameraOff ? "🚫 ເປີດວິດີໂອ" : "📷 ປິດວິດີໂອ";
    camBtn.classList.toggle("active-state", isCameraOff);
  }

  const switchBtn = document.getElementById("switchFacingBtn");
  if (switchBtn) {
    switchBtn.textContent = localFacingMode === "environment" ? "⇄ ກ້ອງໜ້າ" : "⇄ ກ້ອງຫຼັງ";
  }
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
  setStatus(isMicMuted ? "ປິດສຽງແລ້ວ" : "ເປີດສຽງແລ້ວ");
}

function toggleCameraVideo() {
  if (!localStream) {
    setStatus("ຍັງບໍ່ມີສາຍວິດີໂອ");
    return;
  }
  isCameraOff = !isCameraOff;
  localStream.getVideoTracks().forEach((track) => {
    track.enabled = !isCameraOff;
  });
  refreshInCallControlsUI(true);
  setStatus(isCameraOff ? "ປິດວິດີໂອແລ້ວ" : "ເປີດວິດີໂອແລ້ວ");
}
async function switchLocalCameraFacing() {
  const prevFacing = localFacingMode;
  const nextFacing = prevFacing === "user" ? "environment" : "user";

  try {
    setStatus(nextFacing === "environment" ? "ກຳລັງປິດກ້ອງໜ້າ ແລະ ເປີດກ້ອງຫຼັງ..." : "ກຳລັງປິດກ້ອງຫຼັງ ແລະ ເປີດກ້ອງໜ້າ...");

    // 1. ປິດ video track ເກົ່າກ່ອນເພື່ອປົດລັອກ hardware ກ້ອງໃນມືຖື
    if (localStream) {
      localStream.getVideoTracks().forEach((track) => {
        track.stop();
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 120));

    // 2. ລອງເປີດກ້ອງໃໝ່ (ລອງແບບ exact ກ່ອນ ແລ້ວ fallback ເປັນ ideal)
    let nextVideoStream = null;
    try {
      nextVideoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: nextFacing } },
        audio: false
      });
    } catch (_) {
      nextVideoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing } },
        audio: false
      });
    }

    const newVideoTrack = nextVideoStream.getVideoTracks()[0];
    if (!newVideoTrack) {
      throw new Error("ບໍ່ພົບ track ວິດີໂອຂອງກ້ອງໃໝ່");
    }
    newVideoTrack.enabled = !isCameraOff;

    // 3. ປ່ຽນ track ໃນ WebRTC PeerConnection
    if (peerConnection) {
      const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(newVideoTrack);
      }
    }

    // 4. ອັບເດດ localStream ໂດຍຮັກສາ audio track ເດີມໄວ້
    const audioTracks = localStream ? localStream.getAudioTracks() : [];
    localStream = new MediaStream([...audioTracks, newVideoTrack]);

    const localVideoEl = document.getElementById("localVideo");
    if (localVideoEl) {
      localVideoEl.srcObject = localStream;
    }

    localFacingMode = nextFacing;
    renderVideoStageLayout();
    refreshInCallControlsUI(true);
    setStatus(localFacingMode === "environment" ? "ສະຫຼັບເປັນກ້ອງຫຼັງແລ້ວ" : "ສະຫຼັບເປັນກ້ອງໜ້າແລ້ວ");
  } catch (err) {
    // 5. ຖ້າເປີດກ້ອງໃໝ່ບໍ່ໄດ້ ໃຫ້ກັບໄປເປີດກ້ອງເດີມຄືນ
    try {
      const fallbackStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: prevFacing } },
        audio: false
      });
      const fallbackTrack = fallbackStream.getVideoTracks()[0];
      if (fallbackTrack) {
        fallbackTrack.enabled = !isCameraOff;
        if (peerConnection) {
          const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
          if (videoSender) {
            await videoSender.replaceTrack(fallbackTrack);
          }
        }
        const audioTracks = localStream ? localStream.getAudioTracks() : [];
        localStream = new MediaStream([...audioTracks, fallbackTrack]);
        const localVideoEl = document.getElementById("localVideo");
        if (localVideoEl) localVideoEl.srcObject = localStream;
      }
    } catch (_) {}

    localFacingMode = prevFacing;
    renderVideoStageLayout();
    refreshInCallControlsUI(true);
    setStatus(`ສະຫຼັບກ້ອງບໍ່ໄດ້: ${err.message}`);
  }
}
function setCallState(inCall, connected = false) {
  const badge = document.getElementById("callStateBadge");
  const callStage = document.getElementById("callStage");
  const callLogs = document.getElementById("callLogsSection");

  if (callStage) {
    callStage.style.display = inCall ? "flex" : "none";
  }
  if (callLogs) {
    callLogs.style.display = inCall ? "none" : "flex";
  }

  if (inCall) {
    isCallConnected = Boolean(connected);
    if (badge) {
      badge.textContent = isCallConnected ? "ກຳລັງລົມສາຍ" : "ກຳລັງໂທ...";
      badge.style.background = isCallConnected
        ? "rgba(22, 163, 74, 0.24)"
        : "rgba(245, 158, 11, 0.24)";
      badge.style.color = isCallConnected ? "#86efac" : "#fcd34d";
      badge.style.borderColor = isCallConnected
        ? "rgba(22, 163, 74, 0.5)"
        : "rgba(245, 158, 11, 0.5)";
    }
    const shell = document.getElementById("appShell");
    if (shell) shell.scrollTop = 0;
    renderVideoStageLayout();
  } else {
    isCallConnected = false;
    if (badge) {
      badge.textContent = "ນອກສາຍ";
      badge.style.background = "rgba(59, 130, 246, 0.2)";
      badge.style.color = "#93c5fd";
      badge.style.borderColor = "rgba(59, 130, 246, 0.4)";
    }
    isHandRaised = false;
    isMicMuted = false;
    isCameraOff = false;
    localFacingMode = "user";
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
  return (
    document.getElementById("myId")?.value ||
    localStorage.getItem(LOCKED_MY_ID_STORAGE_KEY) ||
    localStorage.getItem("vong_call_my_id") ||
    ""
  ).trim();
}

function getTargetIdValue() {
  return (document.getElementById("targetId")?.value || "").trim();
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
    setStatus("ກະລຸນາຜູກ ID ຂອງທ່ານກ່ອນ");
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
    setStatus("ກະລຸນາຜູກ ID ຂອງທ່ານ ແລະ ເລືອກ ID ປາຍທາງກ່ອນເປີດກ້ອງ");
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
    saveUserToFirestore(myId, token, true);
  }
};

async function saveUserToFirestore(myId, token, isOnline = true) {
  const payload = {
    userId: myId,
    deviceId: currentDeviceId,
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
  const alreadyLocked = (localStorage.getItem(LOCKED_MY_ID_STORAGE_KEY) || "").trim();
  if (alreadyLocked) {
    lockMyIdInputUI(alreadyLocked);
    setStatus(`ເຄື່ອງນີ້ຜູກກັບ ID "${alreadyLocked}" ແລ້ວ — ບໍ່ສາມາດເພີ່ມ, ລຶບ ຫຼື ແກ້ໄຂໄດ້`);
    return;
  }

  const myIdInput = document.getElementById("myId");
  const myId = (myIdInput?.value || "").trim();
  if (!myId) {
    setStatus("ກະລຸນາປ້ອນ ID ຂອງທ່ານກ່ອນ (ຜູກໄດ້ຄັ້ງດຽວ/ເຄື່ອງ)");
    return;
  }

  const lockRef = db.collection("device_locks").doc(currentDeviceId);
  const existingLock = await lockRef.get().catch(() => null);
  if (existingLock && existingLock.exists && existingLock.data().lockedUserId) {
    const boundId = String(existingLock.data().lockedUserId).trim();
    localStorage.setItem(LOCKED_MY_ID_STORAGE_KEY, boundId);
    localStorage.setItem("vong_call_my_id", boundId);
    lockMyIdInputUI(boundId);
    setStatus(`ເຄື່ອງນີ້ຖືກຜູກກັບ ID "${boundId}" ແລ້ວ`);
    return;
  }

  const userDoc = await db.collection("users").doc(myId).get().catch(() => null);
  if (userDoc && userDoc.exists && userDoc.data().deviceId && userDoc.data().deviceId !== currentDeviceId) {
    setStatus(`ID "${myId}" ຖືກໃຊ້ງານຢູ່ເຄື່ອງອື່ນແລ້ວ — ກະລຸນາໃຊ້ ID ໃໝ່`);
    return;
  }

  await lockRef.set({
    deviceId: currentDeviceId,
    lockedUserId: myId,
    lockedAt: Date.now()
  });

  localStorage.setItem(LOCKED_MY_ID_STORAGE_KEY, myId);
  localStorage.setItem("vong_call_my_id", myId);
  lockMyIdInputUI(myId);

  const token = currentFcmToken || localStorage.getItem("vong_call_fcm_token") || "";
  await saveUserToFirestore(myId, token, true);
  listenForIncomingCalls(myId);
  listenUsersList();
  syncChatChannel();
  setStatus(`ຜູກ ID "${myId}" ກັບເຄື່ອງນີ້ສຳເລັດແລ້ວ — ບໍ່ສາມາດເພີ່ມ, ລຶບ ຫຼື ແກ້ໄຂໄດ້`);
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
              addCallLogEntry("incoming", callerId);
              joinCallByRoomId(roomId);
            } else {
              addCallLogEntry("missed", callerId);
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
    document.getElementById("localVideo").srcObject = localStream;
    return localStream;
  }
  localStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: localFacingMode } },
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
      setCallState(true, true);
    } else if (["disconnected", "failed", "closed"].includes(pc.connectionState)) {
      setCallState(false, false);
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

    if (isCallerRole && (data.answer || data.status === "accepted")) {
      if (data.answer && !pc.currentRemoteDescription) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
      }
      setCallState(true, true);
      setStatus(`ເຊື່ອມຕໍ່ສາຍກັບ ID ${targetLabel} ແລ້ວ`);
    }
    if (data.status === "rejected") {
      if (isCallerRole && targetLabel) {
        addCallLogEntry("missed", targetLabel);
      }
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
      setStatus("ກະລຸນາຜູກ ID ຂອງທ່ານກ່ອນ");
      return;
    }
    if (!targetId) {
      setStatus("ກະລຸນາປ້ອນ ID ປາຍທາງທີ່ຢາກໂທຫາ");
      return;
    }

    activePeerId = targetId;
    isCallerRole = true;
    addCallLogEntry("outgoing", targetId);
    await saveUserToFirestore(callerId, currentFcmToken || localStorage.getItem("vong_call_fcm_token") || "", true);

    const targetDoc = await db.collection("users").doc(targetId).get();
    if (!targetDoc.exists) {
      setStatus(`ບໍ່ພົບຜູ້ໃຊ້ ID "${targetId}" ໃນລະບົບ`);
      return;
    }

    const roomId = `call_${callerId}_${targetId}_${Date.now()}`;
    currentRoomId = roomId;
    setCallState(true, false);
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

    setStatus(`ກຳລັງໂທຫາ ID ${targetId} (ກຳລັງສົ່ງ FCM)...`);
    const pushRes = await sendCallPushWithTimeout({
      targetUserId: targetId,
      callerId,
      callerName: callerId,
      roomId
    }, 8000);

    if (!pushRes.ok) {
      setStatus(`ໂທອອກແລ້ວ ແຕ່ FCM ຊ້າ/ມີບັນຫາ: ${pushRes.error || pushRes.result?.error || pushRes.status}`);
    } else {
      setStatus(`ກຳລັງໂທຫາ ID ${targetId} (ສົ່ງ FCM ແລ້ວ)...`);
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
    setCallState(true, false);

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

    setCallState(true, true);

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
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }
  const localVideo = document.getElementById("localVideo");
  if (localVideo) localVideo.srcObject = null;

  const remoteVideo = document.getElementById("remoteVideo");
  if (remoteVideo) remoteVideo.srcObject = null;

  currentRoomId = null;
  isCallerRole = false;
  setCallState(false, false);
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

  warmupFcmServer();
  setCallState(false, false);
  switchMainTab("call");
  renderCallLogs();
  initSingleIdDeviceLock();

  const params = new URLSearchParams(window.location.search);
  const incomingRoom = params.get("incoming_room_id");
  const autoJoin = params.get("auto_join_call") === "1";

  if (incomingRoom && autoJoin) {
    setTimeout(() => {
      joinCallByRoomId(incomingRoom);
    }, 600);
  }
});
