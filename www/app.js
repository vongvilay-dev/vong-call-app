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
