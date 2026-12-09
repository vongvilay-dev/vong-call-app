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
const FRIENDS_STORAGE_KEY = "vong_call_friends_v1";
const THEME_STORAGE_KEY = "vong_call_theme_v1";
const PROFILE_AVATAR_STORAGE_KEY = "vong_call_profile_avatar_v1";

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
let currentMyAvatarUrl = localStorage.getItem(PROFILE_AVATAR_STORAGE_KEY) || "";
const peerAvatarCache = {};

let localStream = null;
let peerConnection = null;
let currentRoomId = null;
let isCallerRole = false;
let activePeerId = "";
let activeGroupId = null;
let activeGroupName = "";
let callDocUnsub = null;
let remoteCandidatesUnsub = null;
let incomingCallsUnsub = null;

let isHandRaised = false;
let isMicMuted = false;
let isCameraOff = false;
let localFacingMode = "user";
let isCallConnected = false;

let callConnectedAt = null;
let callTimerInterval = null;
let screenShareStream = null;
let isSharingScreen = false;

let currentMainTab = "call"; // "call" | "chat" | "group"
let currentCallLogTab = "incoming"; // "incoming" | "missed" | "outgoing"
let selectedGroupMembers = new Set();
let groupsListUnsub = null;

let activeChatKey = null;
let chatMessagesUnsub = null;
let peerPresenceUnsub = null;
let typingTimeout = null;
let mediaRecorder = null;
let audioChunks = [];
let isRecordingVoice = false;

let photoCamStream = null;
let photoCamFacing = "user";

const THEMES = [
  { id: "dark", label: "🎨 ທີມ: ມືດ" },
  { id: "light", label: "☀️ ທີມ: ສະຫວ່າງ" },
  { id: "emerald", label: "🌿 ທີມ: ມໍຣະກົດ" }
];

function applyAppTheme(themeId) {
  const found = THEMES.find((t) => t.id === themeId) || THEMES[0];
  if (found.id === "dark") {
    document.body.removeAttribute("data-theme");
  } else {
    document.body.setAttribute("data-theme", found.id);
  }
  localStorage.setItem(THEME_STORAGE_KEY, found.id);
  const btn = document.getElementById("themeCycleBtn");
  if (btn) btn.textContent = found.label;
}

function cycleAppTheme() {
  const cur = localStorage.getItem(THEME_STORAGE_KEY) || "dark";
  const idx = THEMES.findIndex((t) => t.id === cur);
  const next = THEMES[(idx + 1) % THEMES.length];
  applyAppTheme(next.id);
  setStatus(`ປ່ຽນເປັນ ${next.label} ແລ້ວ`);
}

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

/* ================= ຮູບໂປຣໄຟລ໌ (ເພີ່ມ / ແກ້ໄຂ / ລົບ) ================= */
function getAvatarInitial(idText) {
  const clean = String(idText || "V").trim();
  return clean ? clean.charAt(0).toUpperCase() : "V";
}

function renderAvatarElement(el, photoUrl, fallbackText) {
  if (!el) return;
  if (photoUrl) {
    el.innerHTML = `<img src="${escapeAttr(photoUrl)}" alt="avatar" />`;
  } else {
    el.textContent = getAvatarInitial(fallbackText);
  }
}

function syncMyAvatarUI() {
  const myId = getMyIdValue();
  renderAvatarElement(document.getElementById("myHeaderAvatar"), currentMyAvatarUrl, myId || "V");
  renderAvatarElement(document.getElementById("profilePreviewAvatar"), currentMyAvatarUrl, myId || "V");

  const idLabel = document.getElementById("profileModalIdLabel");
  if (idLabel) {
    idLabel.textContent = myId ? `ID: ${myId}` : "ຍັງບໍ່ໄດ້ຜູກ ID";
  }

  const uploadBtn = document.getElementById("uploadAvatarBtn");
  if (uploadBtn) {
    uploadBtn.textContent = currentMyAvatarUrl ? "ແກ້ໄຂຮູບ" : "ເພີ່ມຮູບ";
  }

  const delBtn = document.getElementById("deleteAvatarBtn");
  if (delBtn) {
    delBtn.style.display = currentMyAvatarUrl ? "inline-block" : "none";
  }
}

function openProfileModal() {
  syncMyAvatarUI();
  const modal = document.getElementById("profileModal");
  if (modal) modal.style.display = "flex";
}

function closeProfileModal() {
  const modal = document.getElementById("profileModal");
  if (modal) modal.style.display = "none";
}

async function compressImageToAvatarDataUrl(file, maxSize = 280, quality = 0.78) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext("2d");

        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;

        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, maxSize, maxSize);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function persistAvatarToCloudAndLocal(dataUrlOrEmpty) {
  currentMyAvatarUrl = dataUrlOrEmpty || "";
  if (currentMyAvatarUrl) {
    localStorage.setItem(PROFILE_AVATAR_STORAGE_KEY, currentMyAvatarUrl);
  } else {
    localStorage.removeItem(PROFILE_AVATAR_STORAGE_KEY);
  }

  const myId = getMyIdValue();
  if (myId) {
    peerAvatarCache[myId] = currentMyAvatarUrl;
    await db.collection("users").doc(myId).set({
      userId: myId,
      photoUrl: currentMyAvatarUrl,
      updatedAt: Date.now()
    }, { merge: true }).catch(() => {});
  }
  syncMyAvatarUI();
  renderFriendsList();
}

async function handleAvatarFileSelected(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  try {
    setStatus("ກຳລັງປັບຂະໜາດ ແລະ ບັນທຶກຮູບໂປຣໄຟລ໌...");
    const compressedDataUrl = await compressImageToAvatarDataUrl(file, 280, 0.78);
    await persistAvatarToCloudAndLocal(compressedDataUrl);
    setStatus("ບັນທຶກຮູບໂປຣໄຟລ໌ສຳເລັດແລ້ວ");
  } catch (err) {
    setStatus(`ຕັ້ງຮູບໂປຣໄຟລ໌ບໍ່ໄດ້: ${err.message}`);
  }
}

async function deleteProfileAvatar() {
  try {
    await persistAvatarToCloudAndLocal("");
    setStatus("ລົບຮູບໂປຣໄຟລ໌ແລ້ວ");
  } catch (err) {
    setStatus(`ລົບຮູບໂປຣໄຟລ໌ບໍ່ໄດ້: ${err.message}`);
  }
}

async function loadPeerAvatar(peerId) {
  if (!peerId) return "";
  if (Object.prototype.hasOwnProperty.call(peerAvatarCache, peerId)) {
    return peerAvatarCache[peerId];
  }
  try {
    const doc = await db.collection("users").doc(peerId).get();
    const url = doc.exists ? String(doc.data().photoUrl || "") : "";
    peerAvatarCache[peerId] = url;
    return url;
  } catch (_) {
    return "";
  }
}

/* ================= ເວລາຮັບສາຍ & ແຊຣ໌ໜ້າຈໍ ================= */
function formatCallDuration(seconds) {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function startCallTimer(connectedTimestamp) {
  stopCallTimer();
  callConnectedAt = connectedTimestamp || Date.now();
  const pill = document.getElementById("callDurationPill");
  if (pill) {
    pill.style.display = "inline-block";
    pill.textContent = formatCallDuration(Math.max(0, Math.floor((Date.now() - callConnectedAt) / 1000)));
  }
  callTimerInterval = setInterval(() => {
    if (!callConnectedAt) return;
    const elapsed = Math.max(0, Math.floor((Date.now() - callConnectedAt) / 1000));
    const el = document.getElementById("callDurationPill");
    if (el) el.textContent = formatCallDuration(elapsed);
  }, 1000);
}

function stopCallTimer() {
  if (callTimerInterval) {
    clearInterval(callTimerInterval);
    callTimerInterval = null;
  }
  callConnectedAt = null;
  const pill = document.getElementById("callDurationPill");
  if (pill) {
    pill.style.display = "none";
    pill.textContent = "00:00";
  }
}

async function stopScreenShare(restoreCamera = true) {
  if (screenShareStream) {
    screenShareStream.getTracks().forEach((t) => t.stop());
    screenShareStream = null;
  }
  isSharingScreen = false;

  if (restoreCamera && localStream) {
    const camTrack = localStream.getVideoTracks()[0];
    if (camTrack && peerConnection) {
      const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(camTrack).catch(() => {});
      }
    }
    const localVideoEl = document.getElementById("localVideo");
    if (localVideoEl) localVideoEl.srcObject = localStream;
  }
  renderVideoStageLayout();
  refreshInCallControlsUI(Boolean(currentRoomId));
}

async function toggleScreenShare() {
  const shareBtn = document.getElementById("shareScreenBtn");
  if (isSharingScreen) {
    await stopScreenShare(true);
    setStatus("ຢຸດແຊຣ໌ໜ້າຈໍແລ້ວ — ກັບມາໃຊ້ກ້ອງ");
    return;
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
    setStatus("ອຸປະກອນ/WebView ນີ້ບໍ່ຮອງຮັບການແຊຣ໌ໜ້າຈໍ");
    return;
  }

  try {
    setStatus("ກຳລັງເລີ່ມແຊຣ໌ໜ້າຈໍ...");
    screenShareStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false
    });

    const screenTrack = screenShareStream.getVideoTracks()[0];
    if (!screenTrack) {
      throw new Error("ບໍ່ພົບ track ໜ້າຈໍ");
    }

    if (peerConnection) {
      const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(screenTrack);
      }
    }

    const localVideoEl = document.getElementById("localVideo");
    if (localVideoEl) {
      localVideoEl.srcObject = screenShareStream;
    }

    isSharingScreen = true;
    if (shareBtn) {
      shareBtn.textContent = "⏹ ຢຸດແຊຣ໌";
      shareBtn.classList.add("active-state");
    }
    renderVideoStageLayout();
    setStatus("ກຳລັງແຊຣ໌ໜ້າຈໍຢູ່");

    screenTrack.onended = () => {
      stopScreenShare(true);
      setStatus("ຢຸດແຊຣ໌ໜ້າຈໍແລ້ວ");
    };
  } catch (err) {
    await stopScreenShare(true);
    setStatus(`ແຊຣ໌ໜ້າຈໍບໍ່ໄດ້: ${err.message}`);
  }
}

/* ================= FCM Server Warmup & Timeout ================= */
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

/* ================= ຄວາມເປັນສ່ວນຕົວ: ຄົ້ນ ID & ເພີ່ມເພື່ອນ ================= */
function getSavedFriends() {
  try {
    const raw = localStorage.getItem(FRIENDS_STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(String).filter(Boolean) : [];
  } catch (_) {
    return [];
  }
}

async function addFriendById(friendId) {
  const cleanId = String(friendId || "").trim();
  const myId = getMyIdValue();
  if (!cleanId) return;
  if (cleanId === myId) {
    setStatus("ບໍ່ສາມາດເພີ່ມ ID ຂອງຕົວເອງເປັນເພື່ອນໄດ້");
    return;
  }

  const current = new Set(getSavedFriends());
  current.add(cleanId);
  const list = Array.from(current);
  localStorage.setItem(FRIENDS_STORAGE_KEY, JSON.stringify(list));

  if (myId) {
    await db.collection("friends").doc(myId).set({
      userId: myId,
      friendIds: list,
      updatedAt: Date.now()
    }, { merge: true }).catch(() => {});
  }

  renderFriendsList();
  renderGroupMemberChips();
  setStatus(`ເພີ່ມເພື່ອນ ID "${cleanId}" ແລ້ວ`);
}

async function syncFriendsFromCloud(myId) {
  if (!myId) return;
  try {
    const doc = await db.collection("friends").doc(myId).get();
    if (doc.exists && Array.isArray(doc.data().friendIds)) {
      const merged = Array.from(new Set([...getSavedFriends(), ...doc.data().friendIds.map(String)]));
      localStorage.setItem(FRIENDS_STORAGE_KEY, JSON.stringify(merged));
    }
  } catch (_) {}
  renderFriendsList();
  renderGroupMemberChips();
}

async function searchUserByExactId() {
  const input = document.getElementById("searchFriendInput");
  const box = document.getElementById("searchResultBox");
  const queryId = (input?.value || "").trim();
  if (!box) return;

  if (!queryId) {
    box.innerHTML = "";
    setStatus("ກະລຸນາປ້ອນ ID ທີ່ຕ້ອງການຄົ້ນຫາ");
    return;
  }

  box.innerHTML = `<div class="search-result-card"><span class="hint-text">ກຳລັງຄົ້ນຫາ ID "${escapeHtml(queryId)}"...</span></div>`;

  try {
    const doc = await db.collection("users").doc(queryId).get();
    if (!doc.exists) {
      box.innerHTML = `<div class="search-result-card"><span class="hint-text">ບໍ່ພົບຜູ້ໃຊ້ ID "${escapeHtml(queryId)}"</span></div>`;
      return;
    }

    const d = doc.data();
    const photoUrl = String(d.photoUrl || "");
    peerAvatarCache[queryId] = photoUrl;
    const isOnline = Boolean(d.online) && (Date.now() - Number(d.lastSeen || 0) < 90000);
    const alreadyFriend = getSavedFriends().includes(queryId);

    const avatarHtml = photoUrl
      ? `<div class="avatar-circle sm"><img src="${escapeAttr(photoUrl)}" alt="avatar" /></div>`
      : `<div class="avatar-circle sm">${escapeHtml(getAvatarInitial(queryId))}</div>`;

    box.innerHTML = `
      <div class="search-result-card">
        <div class="contact-left">
          ${avatarHtml}
          <div>
            <div class="contact-name">ID: ${escapeHtml(queryId)}</div>
            <div class="presence-text ${isOnline ? "online-dot" : "offline-dot"}">
              ${isOnline ? "● ອອນລາຍຢູ່" : "○ " + formatOfflineDuration(d.lastSeen || d.updatedAt)}
            </div>
          </div>
        </div>
        <button class="btn-call" type="button" onclick="addFriendById('${escapeAttr(queryId)}')">
          ${alreadyFriend ? "✓ ເພີ່ມແລ້ວ" : "+ ເພີ່ມເພື່ອນ"}
        </button>
      </div>
    `;
  } catch (err) {
    box.innerHTML = `<div class="search-result-card"><span class="hint-text">ຄົ້ນຫາບໍ່ໄດ້: ${escapeHtml(err.message)}</span></div>`;
  }
}

function renderFriendsList() {
  const listEl = document.getElementById("contactList");
  if (!listEl) return;
  const friends = getSavedFriends();
  const currentTarget = activePeerId || getTargetIdValue();

  if (!friends.length) {
    listEl.innerHTML = `<div class="chat-empty">ຍັງບໍ່ມີເພື່ອນ — ຄົ້ນ ID ແລ້ວກົດເພີ່ມເພື່ອນ</div>`;
    return;
  }

  listEl.innerHTML = "";
  friends.forEach((uid) => {
    const cachedPhoto = peerAvatarCache[uid] || "";
    const avatarHtml = cachedPhoto
      ? `<div class="avatar-circle sm"><img src="${escapeAttr(cachedPhoto)}" alt="avatar" /></div>`
      : `<div class="avatar-circle sm">${escapeHtml(getAvatarInitial(uid))}</div>`;

    const div = document.createElement("div");
    div.className = `contact-item ${uid === currentTarget ? "active" : ""}`;
    div.onclick = () => selectPersonToChat(uid);
    div.innerHTML = `
      <div class="contact-left">
        ${avatarHtml}
        <div>
          <div class="contact-name">ID: ${escapeHtml(uid)}</div>
          <div class="hint-text">ເພື່ອນທີ່ເພີ່ມໄວ້</div>
        </div>
      </div>
      <span class="badge">${uid === currentTarget ? "ເລືອກແລ້ວ" : "ເຂົ້າແຊັດ"}</span>
    `;
    listEl.appendChild(div);

    if (!Object.prototype.hasOwnProperty.call(peerAvatarCache, uid)) {
      loadPeerAvatar(uid).then((url) => {
        if (url) renderFriendsList();
      });
    }
  });
}

/* ================= ເມນູກຸ່ມແຊັດ & ສ້າງກຸ່ມແຊັດ ================= */
function renderGroupMemberChips() {
  const container = document.getElementById("groupMemberChips");
  if (!container) return;
  const candidates = Array.from(new Set([...getSavedFriends(), ...Array.from(selectedGroupMembers)]));

  if (!candidates.length) {
    container.innerHTML = `<span class="hint-text">ຍັງບໍ່ມີ ID ເພື່ອນ — ປ້ອນ ID ດ້ານເທິງເພື່ອເພີ່ມເຂົ້າກຸ່ມ</span>`;
    return;
  }

  container.innerHTML = "";
  candidates.forEach((uid) => {
    const active = selectedGroupMembers.has(uid);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `member-chip ${active ? "selected" : ""}`;
    chip.textContent = `${active ? "✓ " : "+ "}${uid}`;
    chip.onclick = () => {
      if (selectedGroupMembers.has(uid)) {
        selectedGroupMembers.delete(uid);
      } else {
        selectedGroupMembers.add(uid);
      }
      renderGroupMemberChips();
    };
    container.appendChild(chip);
  });
}

function addExtraGroupMemberChip() {
  const input = document.getElementById("extraGroupMemberInput");
  const uid = (input?.value || "").trim();
  const myId = getMyIdValue();
  if (!uid) return;
  if (uid === myId) {
    setStatus("ID ຂອງທ່ານຢູ່ໃນກຸ່ມອັດຕະໂນມັດແລ້ວ");
    return;
  }
  selectedGroupMembers.add(uid);
  if (input) input.value = "";
  renderGroupMemberChips();
}

async function createNewChatGroup() {
  const myId = getMyIdValue();
  if (!myId) {
    setStatus("ກະລຸນາຜູກ ID ຂອງທ່ານກ່ອນສ້າງກຸ່ມ");
    return;
  }

  const nameInput = document.getElementById("newGroupNameInput");
  const groupName = (nameInput?.value || "").trim() || `ກຸ່ມຂອງ ${myId}`;
  const members = Array.from(new Set([myId, ...Array.from(selectedGroupMembers)]));

  if (members.length < 2) {
    setStatus("ກະລຸນາເລືອກ ຫຼື ປ້ອນ ID ສະມາຊິກຢ່າງໜ້ອຍ 1 ຄົນ");
    return;
  }

  const groupId = "grp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  await db.collection("chat_groups").doc(groupId).set({
    groupId,
    name: groupName,
    createdBy: myId,
    members,
    createdAt: Date.now()
  });

  if (nameInput) nameInput.value = "";
  selectedGroupMembers.clear();
  renderGroupMemberChips();
  setStatus(`ສ້າງກຸ່ມ "${groupName}" ສຳເລັດແລ້ວ`);
  openGroupChatRoom(groupId, groupName, members.length);
}

function listenMyGroups() {
  const myId = getMyIdValue();
  const listEl = document.getElementById("groupList");
  if (!listEl) return;

  if (!myId) {
    listEl.innerHTML = `<div class="chat-empty">ກະລຸນາຜູກ ID ກ່ອນເພື່ອເບິ່ງກຸ່ມແຊັດ</div>`;
    return;
  }

  if (groupsListUnsub) {
    groupsListUnsub();
    groupsListUnsub = null;
  }

  groupsListUnsub = db.collection("chat_groups")
    .where("members", "array-contains", myId)
    .onSnapshot((snap) => {
      const items = [];
      snap.forEach((doc) => {
        const g = doc.data();
        items.push({
          groupId: g.groupId || doc.id,
          name: g.name || "ກຸ່ມແຊັດ",
          members: Array.isArray(g.members) ? g.members : [],
          createdAt: g.createdAt || 0
        });
      });

      items.sort((a, b) => Number(b.createdAt) - Number(a.createdAt));

      if (!items.length) {
        listEl.innerHTML = `<div class="chat-empty">ຍັງບໍ່ມີກຸ່ມແຊັດ — ສ້າງກຸ່ມໃໝ່ດ້ານເທິງໄດ້ເລີຍ</div>`;
        return;
      }

      listEl.innerHTML = "";
      items.forEach((grp) => {
        const div = document.createElement("div");
        div.className = `group-item ${grp.groupId === activeGroupId ? "active" : ""}`;
        div.onclick = () => openGroupChatRoom(grp.groupId, grp.name, grp.members.length);
        div.innerHTML = `
          <div>
            <div class="contact-name">👥 ${escapeHtml(grp.name)}</div>
            <div class="hint-text">ສະມາຊິກ ${grp.members.length} ຄົນ</div>
          </div>
          <span class="badge">ເຂົ້າກຸ່ມ</span>
        `;
        listEl.appendChild(div);
      });
    });
}

function openGroupChatRoom(groupId, groupName, memberCount = 0) {
  activeGroupId = groupId;
  activeGroupName = groupName;
  activePeerId = "";

  const titleEl = document.getElementById("chatPeerTitle");
  const presEl = document.getElementById("chatPeerPresence");
  renderAvatarElement(document.getElementById("chatHeaderAvatar"), "", groupName || "G");
  if (titleEl) titleEl.textContent = `👥 ${groupName}`;
  if (presEl) {
    presEl.className = "presence-text online-dot";
    presEl.textContent = `● ກຸ່ມແຊັດ (${memberCount || ""} ສະມາຊິກ)`;
  }

  if (peerPresenceUnsub) {
    peerPresenceUnsub();
    peerPresenceUnsub = null;
  }

  syncChatChannel();
  applyChatFullscreenState(true);
  markMessagesAsRead();
}

/* ================= Call Logs ================= */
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
      incoming: "ຍັງບໍ່ມີປະຫວັດສາຍໂທເຂົ້າ",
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
      activeGroupId = null;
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
  syncMyAvatarUI();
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
      await syncFriendsFromCloud(boundId);
      listenForIncomingCalls(boundId);
      listenMyGroups();
      syncChatChannel();
      setStatus(`ເຄື່ອງນີ້ຜູກກັບ ID "${boundId}" ແລ້ວ`);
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
      await syncFriendsFromCloud(localLockedId);
      listenForIncomingCalls(localLockedId);
      listenMyGroups();
      syncChatChannel();
      setStatus(`ເຄື່ອງນີ້ຜູກກັບ ID "${localLockedId}" ແລ້ວ`);
    }
  } catch (_) {
    if (localLockedId) {
      lockMyIdInputUI(localLockedId);
      renderFriendsList();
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
  const groupMenuSection = document.getElementById("groupMenuSection");
  const chatRoomSection = document.getElementById("chatRoomSection");

  if (shell) shell.classList.toggle("chat-fullscreen-mode", Boolean(isFullscreenChat));
  if (chromeTop) chromeTop.style.display = isFullscreenChat ? "none" : "flex";
  if (chromeBottom) chromeBottom.style.display = isFullscreenChat ? "none" : "flex";
  if (callSection) callSection.style.display = "none";
  if (chatMenuSection) chatMenuSection.style.display = "none";
  if (groupMenuSection) groupMenuSection.style.display = "none";
  if (chatRoomSection) chatRoomSection.style.display = isFullscreenChat ? "flex" : "none";
}

function switchMainTab(tab) {
  currentMainTab = tab;
  document.getElementById("tabCall")?.classList.toggle("active", tab === "call");
  document.getElementById("tabChat")?.classList.toggle("active", tab === "chat");
  document.getElementById("tabGroup")?.classList.toggle("active", tab === "group");

  const shell = document.getElementById("appShell");
  const chromeTop = document.getElementById("chromeTop");
  const chromeBottom = document.getElementById("chromeBottom");
  const callSection = document.getElementById("callSection");
  const chatMenuSection = document.getElementById("chatMenuSection");
  const groupMenuSection = document.getElementById("groupMenuSection");
  const chatRoomSection = document.getElementById("chatRoomSection");

  if (shell) shell.classList.remove("chat-fullscreen-mode");
  if (chromeTop) chromeTop.style.display = "flex";
  if (chromeBottom) chromeBottom.style.display = "flex";

  if (callSection) callSection.style.display = tab === "call" ? "flex" : "none";
  if (chatMenuSection) chatMenuSection.style.display = tab === "chat" ? "flex" : "none";
  if (groupMenuSection) groupMenuSection.style.display = tab === "group" ? "flex" : "none";
  if (chatRoomSection) chatRoomSection.style.display = "none";

  if (tab === "chat") {
    renderFriendsList();
  } else if (tab === "group") {
    renderGroupMemberChips();
    listenMyGroups();
  }
}

function openChatMenuDuringCall() {
  switchMainTab("chat");
  setStatus("ເປີດເມນູແຊັດແລ້ວ — ຄົ້ນ ID ເພື່ອເພີ່ມເພື່ອນ ຫຼື ເລືອກເພື່ອນເພື່ອແຊັດ");
}

function exitFullscreenChatToMenu() {
  applyChatFullscreenState(false);
  switchMainTab(activeGroupId ? "group" : "chat");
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

  const facingText = isSharingScreen
    ? "ແຊຣ໌ໜ້າຈໍ"
    : (localFacingMode === "environment" ? "ກ້ອງຫຼັງ" : "ກ້ອງໜ້າ");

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

  const hasActiveCall = Boolean(currentRoomId);
  const shouldShowControls = Boolean(showBar || hasActiveCall);

  if (overlay) {
    overlay.style.display = shouldShowControls ? "grid" : "none";
  }
  if (preActions) {
    preActions.style.display = shouldShowControls ? "none" : "flex";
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

  const shareBtn = document.getElementById("shareScreenBtn");
  if (shareBtn) {
    shareBtn.style.display = "inline-block";
    shareBtn.textContent = isSharingScreen ? "⏹ ຢຸດແຊຣ໌" : "🖥 ແຊຣ໌ຈໍ";
    shareBtn.classList.toggle("active-state", isSharingScreen);
  }
}

function updateRemoteHandUI(raised, peerId) {
  const badge = document.getElementById("remoteHandBadge");
  const banner = document.getElementById("peerHandBanner");
  if (!badge || !banner) return;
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
    setStatus(
      nextFacing === "environment"
        ? "ກຳລັງປິດກ້ອງໜ້າ ແລະ ເປີດກ້ອງຫຼັງ..."
        : "ກຳລັງປິດກ້ອງຫຼັງ ແລະ ເປີດກ້ອງໜ້າ..."
    );

    if (localStream) {
      localStream.getVideoTracks().forEach((track) => {
        track.stop();
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 120));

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

    if (peerConnection && !isSharingScreen) {
      const videoSender = peerConnection
        .getSenders()
        .find((s) => s.track && s.track.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(newVideoTrack);
      }
    }

    const audioTracks = localStream ? localStream.getAudioTracks() : [];
    localStream = new MediaStream([...audioTracks, newVideoTrack]);

    const localVideoEl = document.getElementById("localVideo");
    if (localVideoEl && !isSharingScreen) {
      localVideoEl.srcObject = localStream;
      localVideoEl.play().catch(() => {});
    }

    localFacingMode = nextFacing;
    renderVideoStageLayout();
    refreshInCallControlsUI(true);
    setStatus(
      localFacingMode === "environment"
        ? "ສະຫຼັບເປັນກ້ອງຫຼັງແລ້ວ"
        : "ສະຫຼັບເປັນກ້ອງໜ້າແລ້ວ"
    );
  } catch (err) {
    localFacingMode = prevFacing;
    renderVideoStageLayout();
    refreshInCallControlsUI(true);
    setStatus(`ສະຫຼັບກ້ອງບໍ່ໄດ້: ${err.message}`);
  }
}


    const newVideoTrack = nextVideoStream.getVideoTracks()[0];
    if (!newVideoTrack) {
      throw new Error("ບໍ່ພົບ track ວິດີໂອຂອງກ້ອງໃໝ່");
    }
    newVideoTrack.enabled = !isCameraOff;

    if (peerConnection && !isSharingScreen) {
      const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(newVideoTrack);
      }
    }

    const audioTracks = localStream ? localStream.getAudioTracks() : [];
    localStream = new MediaStream([...audioTracks, newVideoTrack]);

    const localVideoEl = document.getElementById("localVideo");
    if (localVideoEl && !isSharingScreen) {
      localVideoEl.srcObject = localStream;
      localVideoEl.play().catch(() => {});
    }

    localFacingMode = nextFacing;
    renderVideoStageLayout();
    refreshInCallControlsUI(true);
    setStatus(localFacingMode === "environment" ? "ສະຫຼັບເປັນກ້ອງຫຼັງແລ້ວ" : "ສະຫຼັບເປັນກ້ອງໜ້າແລ້ວ");
  } catch (err) {
    localFacingMode = prevFacing;
    renderVideoStageLayout();
    refreshInCallControlsUI(true);
    setStatus(`ສະຫຼັບກ້ອງບໍ່ໄດ້: ${err.message}`);
  }
}

    await new Promise((resolve) => setTimeout(resolve, 120));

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

    if (peerConnection && !isSharingScreen) {
      const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(newVideoTrack);
      }
    }

    const audioTracks = localStream ? localStream.getAudioTracks() : [];
    localStream = new MediaStream([...audioTracks, newVideoTrack]);

    const localVideoEl = document.getElementById("localVideo");
    if (localVideoEl && !isSharingScreen) {
      localVideoEl.srcObject = localStream;
    }

    localFacingMode = nextFacing;
    renderVideoStageLayout();
    refreshInCallControlsUI(true);
    setStatus(localFacingMode === "environment" ? "ສະຫຼັບເປັນກ້ອງຫຼັງແລ້ວ" : "ສະຫຼັບເປັນກ້ອງໜ້າແລ້ວ");
  } catch (err) {
    try {
      const fallbackStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: prevFacing } },
        audio: false
      });
      const fallbackTrack = fallbackStream.getVideoTracks()[0];
      if (fallbackTrack) {
        fallbackTrack.enabled = !isCameraOff;
        if (peerConnection && !isSharingScreen) {
          const videoSender = peerConnection.getSenders().find((s) => s.track && s.track.kind === "video");
          if (videoSender) {
            await videoSender.replaceTrack(fallbackTrack);
          }
        }
        const audioTracks = localStream ? localStream.getAudioTracks() : [];
        localStream = new MediaStream([...audioTracks, fallbackTrack]);
        const localVideoEl = document.getElementById("localVideo");
        if (localVideoEl && !isSharingScreen) localVideoEl.srcObject = localStream;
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
    if (isCallConnected && !callTimerInterval) {
      startCallTimer(Date.now());
    }
    if (badge) {
      badge.textContent = isCallConnected ? "ກຳລັງລົມສາຍ" : "ກຳລັງໂທ...";
      badge.style.background = isCallConnected
        ? "rgba(22, 163, 74, 0.24)"
        : "rgba(245, 158, 11, 0.24)";
      badge.style.color = isCallConnected ? "#4ade80" : "#fcd34d";
      badge.style.borderColor = isCallConnected
        ? "rgba(22, 163, 74, 0.5)"
        : "rgba(245, 158, 11, 0.5)";
    }
    const shell = document.getElementById("appShell");
    if (shell) shell.scrollTop = 0;
    renderVideoStageLayout();
  } else {
    stopCallTimer();
    isCallConnected = false;
    if (badge) {
      badge.textContent = "ນອກສາຍ";
      badge.style.background = "rgba(59, 130, 246, 0.2)";
      badge.style.color = "var(--text)";
      badge.style.borderColor = "var(--border)";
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

function selectPersonToChat(peerId) {
  activeGroupId = null;
  activeGroupName = "";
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
    renderAvatarElement(document.getElementById("chatHeaderAvatar"), "", "U");
    if (titleEl) titleEl.textContent = "ຫ້ອງແຊັດ";
    if (presEl) {
      presEl.className = "presence-text offline-dot";
      presEl.textContent = "ຍັງບໍ່ໄດ້ເລືອກຄົນ/ກຸ່ມ";
    }
    return;
  }

  if (titleEl) titleEl.textContent = `ຫ້ອງແຊັດ · ID ${peerId}`;
  renderAvatarElement(document.getElementById("chatHeaderAvatar"), peerAvatarCache[peerId] || "", peerId);

  peerPresenceUnsub = db.collection("users").doc(peerId).onSnapshot((doc) => {
    if (!doc.exists) {
      if (presEl) {
        presEl.className = "presence-text offline-dot";
        presEl.textContent = "ອອບລາຍ";
      }
      return;
    }
    const d = doc.data();
    const photoUrl = String(d.photoUrl || "");
    peerAvatarCache[peerId] = photoUrl;
    renderAvatarElement(document.getElementById("chatHeaderAvatar"), photoUrl, peerId);

    const isOnline = Boolean(d.online) && (Date.now() - Number(d.lastSeen || 0) < 90000);
    if (presEl) {
      if (isOnline) {
        presEl.className = "presence-text online-dot";
        presEl.textContent = "● ອອນລາຍຢູ່";
      } else {
        presEl.className = "presence-text offline-dot";
        presEl.textContent = "○ " + formatOfflineDuration(d.lastSeen || d.updatedAt);
      }
    }
  });
}

function resolveChatKey() {
  if (currentRoomId) return `call_${currentRoomId}`;
  if (activeGroupId) return `group_${activeGroupId}`;
  const myId = getMyIdValue();
  const peerId = activePeerId || getTargetIdValue();
  if (!myId || !peerId) return null;
  const pair = [myId, peerId].sort();
  return `direct_${pair[0]}_${pair[1]}`;
}

function onIdentityChange() {
  const peerId = getTargetIdValue();
  if (peerId) {
    activePeerId = peerId;
    activeGroupId = null;
  }
  listenPeerPresence(activePeerId);
  syncChatChannel();
  renderFriendsList();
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
  const peerId = activeGroupId ? "" : (activePeerId || getTargetIdValue());
  if (!activeGroupId) {
    listenPeerPresence(peerId);
  }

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
  if (typingEl) typingEl.textContent = "";

  if (!activeChatKey) {
    if (listEl) listEl.innerHTML = `<div class="chat-empty">ເລືອກເພື່ອນ ຫຼື ກຸ່ມແຊັດເພື່ອເລີ່ມສົນທະນາ</div>`;
    return;
  }

  if (listEl) listEl.innerHTML = `<div class="chat-empty">ກຳລັງໂຫຼດຂໍ້ຄວາມ...</div>`;

  chatMessagesUnsub = db.collection("chats")
    .doc(activeChatKey)
    .collection("messages")
    .orderBy("createdAt", "asc")
    .limitToLast(100)
    .onSnapshot((snap) => {
      const myId = getMyIdValue();
      let latestTypingText = "";
      let hasUnreadFromPeer = false;

      if (!listEl) return;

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

        const senderId = m.senderId || "ປາຍທາງ";
        const avatarUrl = isMe ? currentMyAvatarUrl : (peerAvatarCache[senderId] || "");
        if (!isMe && senderId !== "ປາຍທາງ" && !Object.prototype.hasOwnProperty.call(peerAvatarCache, senderId)) {
          loadPeerAvatar(senderId);
        }

        const rowDiv = document.createElement("div");
        rowDiv.className = `msg-row ${isMe ? "me" : "other"}`;

        const avatarDiv = document.createElement("div");
        avatarDiv.className = "avatar-circle sm";
        renderAvatarElement(avatarDiv, avatarUrl, senderId);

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

        const readHtml = isMe && !activeGroupId
          ? `<div class="msg-read-status ${m.readByPeer ? "seen" : ""}">${m.readByPeer ? "✓✓ ອ່ານແລ້ວ" : "✓ ສົ່ງແລ້ວ"}</div>`
          : "";

        div.innerHTML = `
          <div class="msg-meta">${isMe ? "ຂ້ອຍ" : escapeHtml(senderId)} · ${timeStr}</div>
          ${bodyHtml}
          ${readHtml}
        `;
        rowDiv.appendChild(avatarDiv);
        rowDiv.appendChild(div);
        listEl.appendChild(rowDiv);
      });

      if (typingEl) typingEl.textContent = latestTypingText;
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
  const peerId = activeGroupId ? "" : (activePeerId || getTargetIdValue());
  syncChatChannel();
  if (!activeChatKey || !myId) return;

  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => {}, 1500);

  await db.collection("chats")
    .doc(activeChatKey)
    .collection("messages")
    .add({
      kind: "typing_ping",
      senderId: myId,
      receiverId: peerId,
      groupId: activeGroupId || "",
      readByPeer: true,
      createdAt: Date.now()
    }).catch(() => {});
}

async function writeMessage(payload) {
  const myId = getMyIdValue();
  const peerId = activeGroupId ? "" : (activePeerId || getTargetIdValue());
  if (!myId) {
    setStatus("ກະລຸນາຜູກ ID ຂອງທ່ານກ່ອນ");
    return false;
  }
  if (!currentRoomId && !activeGroupId && !peerId) {
    setStatus("ກະລຸນາເລືອກເພື່ອນ ຫຼື ກຸ່ມແຊັດກ່ອນ");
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
      groupId: activeGroupId || "",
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
  const text = (inputEl?.value || "").trim();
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
  if (videoEl) videoEl.srcObject = photoCamStream;
}

function stopPhotoCameraStream() {
  if (photoCamStream) {
    photoCamStream.getTracks().forEach((t) => t.stop());
    photoCamStream = null;
  }
}

async function openCameraModal() {
  const myId = getMyIdValue();
  const peerId = activeGroupId ? "" : (activePeerId || getTargetIdValue());
  if (!myId || (!currentRoomId && !activeGroupId && !peerId)) {
    setStatus("ກະລຸນາຜູກ ID ຂອງທ່ານ ແລະ ເລືອກເພື່ອນ/ກຸ່ມກ່ອນເປີດກ້ອງ");
    return;
  }

  try {
    const modal = document.getElementById("cameraModal");
    if (modal) modal.style.display = "flex";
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
  const modal = document.getElementById("cameraModal");
  if (modal) modal.style.display = "none";
}

async function captureAndSendPhoto() {
  const videoEl = document.getElementById("photoCamVideo");
  const canvas = document.getElementById("photoCamCanvas");
  if (!videoEl || !canvas || !videoEl.videoWidth || !videoEl.videoHeight) {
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
      if (btn) {
        btn.textContent = "ຢຸດສົ່ງ";
        btn.classList.add("recording");
      }
      setStatus("ກຳລັງບັນທຶກສຽງ... ກົດ 'ຢຸດສົ່ງ' ເພື່ອສົ່ງ");
    } catch (err) {
      setStatus(`ເປີດໄມບັນທຶກສຽງບໍ່ໄດ້: ${err.message}`);
    }
  } else {
    isRecordingVoice = false;
    if (btn) {
      btn.textContent = "ສຽງ";
      btn.classList.remove("recording");
    }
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
    photoUrl: currentMyAvatarUrl || "",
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
    setStatus(`ເຄື່ອງນີ້ຜູກກັບ ID "${alreadyLocked}" ແລ້ວ`);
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
  await syncFriendsFromCloud(myId);
  listenForIncomingCalls(myId);
  listenMyGroups();
  syncChatChannel();
  setStatus(`ຜູກ ID "${myId}" ກັບເຄື່ອງນີ້ສຳເລັດແລ້ວ`);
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
    const lv = document.getElementById("localVideo");
    if (lv) {
      lv.srcObject = localStream;
      lv.play().catch(() => {});
    }
    return localStream;
  }
  localStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: localFacingMode } },
    audio: true
  });
  const lv = document.getElementById("localVideo");
  if (lv) {
    lv.srcObject = localStream;
    lv.play().catch(() => {});
  }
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
    if (remoteVideo && event.streams && event.streams[0]) {
      remoteVideo.srcObject = event.streams[0];
      remoteVideo.play().catch(() => {});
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
    activeGroupId = null;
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
  stopScreenShare(false);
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

const FOOTER_INFO_PAGES = {
  about: {
    title: "ກ່ຽວກັບເຮົາ · Vong Call",
    html: `
      <div><strong>Vong Call</strong> ແມ່ນແອັບພລິເຄຊັນສື່ສານຜ່ານເວັບ ແລະ ມືຖື ພັດທະນາໂດຍ <strong>Vongvilay</strong> ເພື່ອການໂທສຽງ/ວິດີໂອ ແລະ ສົ່ງຂໍ້ຄວາມແບບທັນທີ.</div>
      <ul>
        <li>ຮອງຮັບການໂທວິດີໂອ ແລະ ສຽງແບບ Peer-to-Peer (WebRTC)</li>
        <li>ມີແຊັດສ່ວນຕົວ ແລະ ກຸ່ມແຊັດພ້ອມຮູບໂປຣໄຟລ໌</li>
        <li>ປັບປ່ຽນທີມສີໄດ້ (ມືດ, ສະຫວ່າງ, ມໍຣະກົດ)</li>
      </ul>
    `
  },
  services: {
    title: "ບໍລິການຂອງພວກເຮົາ",
    html: `
      <div>ບໍລິການຫຼັກທີ່ມີໃຫ້ໃຊ້ງານໃນ Vong Call:</div>
      <ul>
        <li><strong>ໂທ + ວິດີໂອ:</strong> ໂທອອກ/ຮັບສາຍ, ປິດ-ເປີດໄມ/ກ້ອງ, ສະຫຼັບກ້ອງໜ້າ-ຫຼັງ, ຍົກມື, ແລະ ແຊຣ໌ໜ້າຈໍ (ຕາມອຸປະກອນທີ່ຮອງຮັບ).</li>
        <li><strong>ແຊັດສ່ວນຕົວ:</strong> ສົ່ງຂໍ້ຄວາມ, ສະຕິກເກີ, ໄລ, ຮູບພາບ, ຖ່າຍຮູບສົ່ງ, ວິດີໂອ, ໄຟລ໌, ຂໍ້ຄວາມສຽງ, ແລະ ໂລເຄຊັ່ນ.</li>
        <li><strong>ກຸ່ມແຊັດ:</strong> ສ້າງກຸ່ມສົນທະນາ, ເພີ່ມ ID ສະມາຊິກ, ແລະ ສົນທະນາເປັນກຸ່ມ.</li>
        <li><strong>ຄົ້ນ ID & ໂປຣໄຟລ໌:</strong> ຄົ້ນຫາ ID ເພື່ອນ, ເພີ່ມເພື່ອນ, ແລະ ເພີ່ມ/ແກ້ໄຂ/ລົບ ຮູບໂປຣໄຟລ໌.</li>
      </ul>
    `
  },
  privacy: {
    title: "ນະໂຍບາຍຄວາມເປັນສ່ວນຕົວ",
    html: `
      <div>ພວກເຮົາໃຫ້ຄວາມສຳຄັນກັບຄວາມເປັນສ່ວນຕົວຂອງຜູ້ໃຊ້ງານ:</div>
      <ul>
        <li><strong>ບໍ່ສະແດງລາຍຊື່ ID ທັງໝົດ:</strong> ຜູ້ໃຊ້ຕ້ອງຄົ້ນຫາ ID ແບບກົງຕົວ ແລະ ເພີ່ມເພື່ອນເອງ.</li>
        <li><strong>ການຜູກ ID ກັບເຄື່ອງ:</strong> ລະບົບຜູກ ID ກັບອຸປະກອນເພື່ອຫຼຸດການສວມຮອຍ ID.</li>
        <li><strong>ການເກັບຂໍ້ມູນ:</strong> ຂໍ້ມູນການຕັ້ງຄ່າ, ປະຫວັດສາຍ, ແລະ ຮູບໂປຣໄຟລ໌ຖືກເກັບໃນ <code>localStorage</code> ແລະ Firebase ຕາມການໃຊ້ງານ.</li>
        <li><strong>ການປ້ອງກັນໜ້າຈໍ:</strong> ມີລະບົບເບລີໜ້າຈໍເມື່ອອອກຈາກໜ້າແອັບ ຫຼື ພະຍາຍາມແຄັບໜ້າຈໍ.</li>
      </ul>
    `
  }
};

function openInfoModal(key) {
  const page = FOOTER_INFO_PAGES[key];
  if (!page) return;
  const titleEl = document.getElementById("infoModalTitle");
  const bodyEl = document.getElementById("infoModalBody");
  const modalEl = document.getElementById("infoModal");
  if (titleEl) titleEl.textContent = page.title;
  if (bodyEl) bodyEl.innerHTML = page.html;
  if (modalEl) modalEl.style.display = "flex";
}

function closeInfoModal() {
  const modalEl = document.getElementById("infoModal");
  if (modalEl) modalEl.style.display = "none";
}

window.addEventListener("DOMContentLoaded", () => {
  applyAppTheme(localStorage.getItem(THEME_STORAGE_KEY) || "dark");
  syncMyAvatarUI();

  const savedToken = localStorage.getItem("vong_call_fcm_token") || "";
  currentFcmToken = savedToken;
  updateTokenDisplay(savedToken);

  warmupFcmServer();
  setCallState(false, false);
  switchMainTab("call");
  renderCallLogs();
  renderFriendsList();
  renderGroupMemberChips();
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
