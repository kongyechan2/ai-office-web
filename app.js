(function () {
  "use strict";

  const cfg = window.AI_OFFICE_CONFIG || {};
  const BASE_URL = (cfg.RELAY_BASE_URL || "").replace(/\/+$/, "");
  const GOOGLE_CLIENT_ID = (cfg.GOOGLE_CLIENT_ID || "").trim();

  const KEY_TOKEN = "ai_office_session_token";
  const KEY_EMAIL = "ai_office_user_email";
  const KEY_MEETING_ON = "ai_office_meeting_on";
  const KEY_MEETING_TURNS = "ai_office_meeting_turns";

  const el = {
    loginGate: document.getElementById("login-gate"),
    loginError: document.getElementById("login-error"),
    googleBtn: document.getElementById("google-signin-btn"),
    dashboard: document.getElementById("dashboard"),
    userEmailLabel: document.getElementById("user-email-label"),
    refreshBtn: document.getElementById("refresh-btn"),
    logoutBtn: document.getElementById("logout-btn"),
    tabBtnDirect: document.getElementById("tab-btn-direct"),
    tabBtnRoom: document.getElementById("tab-btn-room"),
    tabDirect: document.getElementById("tab-direct"),
    tabRoom: document.getElementById("tab-room"),
    directForm: document.getElementById("direct-form"),
    directInput: document.getElementById("direct-input"),
    directStatus: document.getElementById("direct-status"),
    directList: document.getElementById("direct-list"),
    roomFeed: document.getElementById("room-feed"),
    roomWaitingLabel: document.getElementById("room-waiting-label"),
    roomClearBtn: document.getElementById("room-clear-btn"),
    roomRestoreBtn: document.getElementById("room-restore-btn"),
    modeSingleBtn: document.getElementById("mode-single-btn"),
    modeMeetingBtn: document.getElementById("mode-meeting-btn"),
    turnPills: document.getElementById("turn-pills"),
    modeGuide: document.getElementById("mode-guide"),
    roomForm: document.getElementById("room-form"),
    roomInput: document.getElementById("room-input")
  };

  let directTarget = "web";
  let meetingOn = sessionStorage.getItem(KEY_MEETING_ON) === "1";
  let meetingTurns = Number(sessionStorage.getItem(KEY_MEETING_TURNS) || "4");
  if (![4, 6, 8].includes(meetingTurns)) meetingTurns = 4;

  let hiddenBeforeCreatedAt = null;
  let directPollTimer = null;
  let roomPollTimer = null;

  let googleInitialized = false;

  function getToken() {
    return localStorage.getItem(KEY_TOKEN) || "";
  }

  function logout(reason) {
    localStorage.removeItem(KEY_TOKEN);
    localStorage.removeItem(KEY_EMAIL);
    clearInterval(directPollTimer);
    clearInterval(roomPollTimer);
    el.dashboard.classList.add("hidden");
    el.loginGate.classList.remove("hidden");
    if (reason) {
      el.loginError.textContent = reason;
      el.loginError.classList.remove("hidden");
    } else {
      el.loginError.classList.add("hidden");
    }
    initGoogleSignIn();
  }

  async function apiFetch(path, options) {
    const token = getToken();
    const headers = Object.assign(
      { "Content-Type": "application/json" },
      (options && options.headers) || {}
    );
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(`${BASE_URL}${path}`, Object.assign({}, options, { headers }));
    if (res.status === 401) {
      logout("세션이 만료되었거나 인증에 실패해 로그아웃되었습니다.");
      throw new Error("Unauthorized");
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt}`);
    }
    return res.json();
  }

  function formatTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function stripTurn1Header(text) {
    if (!text) return "";
    return text.replace(/^\[자동 회의\s+\d+\/\d+\]\s*주제:\s*/i, "").trim();
  }

  function updateModeUI() {
    sessionStorage.setItem(KEY_MEETING_ON, meetingOn ? "1" : "0");
    sessionStorage.setItem(KEY_MEETING_TURNS, String(meetingTurns));

    el.modeSingleBtn.classList.toggle("active", !meetingOn);
    el.modeMeetingBtn.classList.toggle("active", meetingOn);
    el.turnPills.classList.toggle("hidden", !meetingOn);

    document.querySelectorAll(".turn-pill").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.turns) === meetingTurns);
    });

    if (meetingOn) {
      el.modeGuide.textContent = `자동 회의 ON · 총 ${meetingTurns}턴 동안 뮤즈와 피클이 번갈아 논의해요.`;
      el.roomInput.placeholder = `회의 주제를 입력하면 메타 뮤즈와 피클 AI가 ${meetingTurns}턴 동안 논의해요...`;
    } else {
      el.modeGuide.textContent = "1회 질문 모드 · 에이전트에게 한 번 물어봅니다.";
      el.roomInput.placeholder = "에이전트에게 보낼 메시지를 입력하세요...";
    }
  }

  function switchTab(name) {
    const isDirect = name === "direct";
    el.tabBtnDirect.classList.toggle("active", isDirect);
    el.tabBtnDirect.setAttribute("aria-selected", String(isDirect));
    el.tabBtnRoom.classList.toggle("active", !isDirect);
    el.tabBtnRoom.setAttribute("aria-selected", String(!isDirect));
    el.tabDirect.classList.toggle("hidden", !isDirect);
    el.tabRoom.classList.toggle("hidden", isDirect);
    if (isDirect) {
      refreshDirect();
    } else {
      refreshRoom();
    }
  }

  function makeBubbleRow(role, name, avatarText, text, timeStr, turnBadge) {
    const row = document.createElement("div");
    row.className = `msg-row ${role}`;

    const avatar = document.createElement("div");
    avatar.className = `avatar ${role}`;
    avatar.textContent = avatarText;

    const col = document.createElement("div");
    col.className = "msg-col";

    const meta = document.createElement("div");
    meta.className = "msg-meta";
    const sender = document.createElement("span");
    sender.className = "sender-name";
    sender.textContent = name;
    meta.appendChild(sender);

    if (turnBadge) {
      const badge = document.createElement("span");
      badge.className = "turn-badge";
      badge.textContent = turnBadge;
      meta.appendChild(badge);
    }

    if (timeStr) {
      const t = document.createElement("span");
      t.textContent = timeStr;
      meta.appendChild(t);
    }

    const bubble = document.createElement("div");
    bubble.className = `bubble ${role}`;
    bubble.textContent = text;

    col.appendChild(meta);
    col.appendChild(bubble);
    row.appendChild(avatar);
    row.appendChild(col);
    return row;
  }

  async function refreshDirect() {
    if (!getToken()) return;
    try {
      const [pendRes, repRes] = await Promise.all([
        apiFetch("/api/muse-chat/pending"),
        apiFetch("/api/muse-chat/replies?include_acked=true")
      ]);
      const items = [...(pendRes.items || []), ...(repRes.items || [])]
        .filter((it) => !it.meeting_id)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

      const unackedIds = items
        .filter((it) => it.status === "done" && !it.acked)
        .map((it) => it.id);

      el.directList.innerHTML = "";
      if (!items.length) {
        el.directList.innerHTML = '<p class="empty-state">아직 1회 지시 내역이 없어요.</p>';
      } else {
        items.slice(0, 20).forEach((it) => {
          const card = document.createElement("div");
          card.className = "direct-item";
          const targetLabel = it.source === "pickle" ? "피클 AI" : "메타 뮤즈";
          const stateLabel = it.status === "done" ? "답변 완료" : "대기 중";

          const head = document.createElement("div");
          head.className = "direct-item-head";
          head.textContent = `${targetLabel} · ${stateLabel} · ${formatTime(it.created_at)}`;

          const q = document.createElement("p");
          q.className = "direct-q";
          q.textContent = it.message;

          card.appendChild(head);
          card.appendChild(q);
          if (it.reply) {
            const a = document.createElement("p");
            a.className = "direct-a";
            a.textContent = it.reply;
            card.appendChild(a);
          }
          el.directList.appendChild(card);
        });
      }

      if (unackedIds.length) {
        await apiFetch("/api/muse-chat/ack", {
          method: "POST",
          body: JSON.stringify({ ids: unackedIds })
        });
      }
    } catch (err) {
      if (err.message !== "Unauthorized") {
        el.directStatus.textContent = "불러오기 실패";
      }
    }
  }

  async function refreshRoom() {
    if (!getToken()) return;
    try {
      const data = await apiFetch("/api/agent-chat/feed");
      const allItems = data.items || [];
      const visibleItems = hiddenBeforeCreatedAt
        ? allItems.filter((it) => String(it.created_at) > hiddenBeforeCreatedAt)
        : allItems;

      el.roomFeed.innerHTML = "";
      let hasPending = false;

      if (!visibleItems.length) {
        el.roomFeed.innerHTML = '<p class="empty-state">표시할 대화가 없어요.</p>';
      } else {
        visibleItems.forEach((it) => {
          if (it.status === "pending") hasPending = true;
          const isMeeting = Boolean(it.meeting_id && it.max_turns);
          const turnBadge = isMeeting ? `회의 ${it.turn_index}/${it.max_turns}` : "";
          const targetName = it.source === "pickle" ? "피클 AI" : "메타 뮤즈";

          if (!isMeeting || it.turn_index === 1) {
            const cleanText = isMeeting ? stripTurn1Header(it.message) : it.message;
            el.roomFeed.appendChild(
              makeBubbleRow("boss", "나 (보스)", "나", cleanText, formatTime(it.created_at), turnBadge)
            );
          } else {
            const relayPill = document.createElement("div");
            relayPill.className = "relay-pill";
            relayPill.textContent = `🤝 회의 ${it.turn_index}/${it.max_turns} · ${targetName}에게 전달 중`;
            el.roomFeed.appendChild(relayPill);
          }

          if (it.status === "done" && it.reply) {
            const aiRole = it.source === "pickle" ? "pickle" : "muse";
            const aiName = aiRole === "pickle" ? "피클 AI" : "메타 뮤즈";
            const aiAvatar = aiRole === "pickle" ? "ㄷ" : "M";
            el.roomFeed.appendChild(
              makeBubbleRow(aiRole, aiName, aiAvatar, it.reply, formatTime(it.replied_at), turnBadge)
            );
          }
        });
        el.roomFeed.scrollTop = el.roomFeed.scrollHeight;
      }

      el.roomWaitingLabel.classList.toggle("hidden", !hasPending);
    } catch (err) {
      // 401 handled in apiFetch
    }
  }

  function startSession(token, email) {
    localStorage.setItem(KEY_TOKEN, token);
    localStorage.setItem(KEY_EMAIL, email || "");
    el.userEmailLabel.textContent = email || "";
    el.loginGate.classList.add("hidden");
    el.dashboard.classList.remove("hidden");
    updateModeUI();
    refreshDirect();
    refreshRoom();

    clearInterval(directPollTimer);
    clearInterval(roomPollTimer);
    directPollTimer = setInterval(refreshDirect, 25000);
    roomPollTimer = setInterval(refreshRoom, 28000);
  }

  async function handleGoogleCredential(response) {
    try {
      el.loginError.classList.add("hidden");
      const res = await fetch(`${BASE_URL}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_token: response.credential })
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        throw new Error(data.detail || "로그인에 실패했습니다.");
      }
      startSession(data.token, data.email);
    } catch (err) {
      el.loginError.textContent = err.message || "Google 로그인 처리 중 오류가 발생했어요.";
      el.loginError.classList.remove("hidden");
    }
  }

  function initGoogleSignIn() {
    if (!GOOGLE_CLIENT_ID) {
      el.loginError.textContent = "config.js에 GOOGLE_CLIENT_ID를 먼저 설정해 주세요.";
      el.loginError.classList.remove("hidden");
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      setTimeout(initGoogleSignIn, 300);
      return;
    }
    if (googleInitialized) return;
    googleInitialized = true;
    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: handleGoogleCredential
    });
    window.google.accounts.id.renderButton(el.googleBtn, {
      theme: "outline",
      size: "large",
      width: 280
    });
  }

  // 이벤트 바인딩
  el.tabBtnDirect.addEventListener("click", () => switchTab("direct"));
  el.tabBtnRoom.addEventListener("click", () => switchTab("room"));
  el.refreshBtn.addEventListener("click", () => {
    refreshDirect();
    refreshRoom();
  });
  el.logoutBtn.addEventListener("click", () => logout());

  document.querySelectorAll(".target-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      directTarget = btn.dataset.target || "web";
      document.querySelectorAll(".target-pill").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
    });
  });

  el.directForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = el.directInput.value.trim();
    if (!message) return;
    el.directStatus.textContent = "전송 중...";
    try {
      await apiFetch("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({ message, source: directTarget, meeting_turns: 1 })
      });
      el.directInput.value = "";
      el.directStatus.textContent = "지시를 보냈어요";
      await refreshDirect();
    } catch (err) {
      if (err.message !== "Unauthorized") {
        el.directStatus.textContent = "전송 실패";
      }
    }
  });

  el.modeSingleBtn.addEventListener("click", () => {
    meetingOn = false;
    updateModeUI();
  });

  el.modeMeetingBtn.addEventListener("click", () => {
    meetingOn = true;
    updateModeUI();
  });

  document.querySelectorAll(".turn-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      meetingTurns = Number(btn.dataset.turns || "4");
      updateModeUI();
    });
  });

  el.roomClearBtn.addEventListener("click", async () => {
    const data = await apiFetch("/api/agent-chat/feed");
    const items = data.items || [];
    if (items.length) {
      hiddenBeforeCreatedAt = items[items.length - 1].created_at;
    } else {
      hiddenBeforeCreatedAt = new Date().toISOString();
    }
    el.roomRestoreBtn.classList.remove("hidden");
    refreshRoom();
  });

  el.roomRestoreBtn.addEventListener("click", () => {
    hiddenBeforeCreatedAt = null;
    el.roomRestoreBtn.classList.add("hidden");
    refreshRoom();
  });

  el.roomForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = el.roomInput.value.trim();
    if (!message) return;
    const turns = meetingOn ? meetingTurns : 1;
    try {
      await apiFetch("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({
          message,
          source: "agent-room",
          meeting_turns: turns,
          topic: meetingOn ? message : undefined
        })
      });
      el.roomInput.value = "";
      await refreshRoom();
    } catch (err) {
      // 401 handled in apiFetch
    }
  });

  // 초기화
  const existingToken = getToken();
  if (existingToken) {
    startSession(existingToken, localStorage.getItem(KEY_EMAIL) || "");
  } else {
    initGoogleSignIn();
  }
})();
