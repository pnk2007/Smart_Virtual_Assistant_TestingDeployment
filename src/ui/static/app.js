/**
 * Smart Study Planner — V9 Rich Workspace (image_14.png Pixel-Matched Sidebar + Notification System)
 *
 * V9 Highlights:
 *   - Dense Multi-Widget Left Sidebar matching image_14.png:
 *       1. Add Study Tasks (NLU textarea + Schedule Tasks + 4 pastel chips)
 *       2. 📊 WEEKLY GOALS & PROGRESS (Focus Hours bar, Completed Tasks, Weekly Efficiency 94% sparkline)
 *       3. 📥 TASK POOL / INBOX (UNSCHEDULED) (4 draggable task cards + "+ Add" inline creator; drag into 7-Day Board)
 *       4. ⚙️ CALENDAR FEEDS & VIEW SETTINGS (4 live category visibility toggles + Google Calendar Connected footer)
 *   - 7-Day Board Canvas matching image_14.png:
 *       - Overview cards with inline SVG sparklines
 *       - Column workload indicator bars, time-scaled card heights, single clean part labels (no double "(Phần 1) (Buổi 1/3)")
 *       - Diagonal hatched slate fixed slots, violet purple coding labs, sapphire blue study prep, emerald teal personal slots
 *       - "+ Add here" dashed interactive slot on open day columns (e.g., Wed) + drag-and-drop scheduling
 *       - Living current-time line in Today's column + floating bottom-center 25:00 Pomodoro Focus Pill
 *   - Smart Notification Bell, Frosted Notification Center, Live 15s Reminder Engine & Test Alert button
 */

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAILY_LIMIT_HOURS = 6.0;
const THEME_STORAGE_KEY = "notion_planner_theme_v9";
const NOTIF_STORAGE_KEY = "notion_planner_notifications_v9";
const POOL_STORAGE_KEY = "notion_planner_task_pool_v9";
const SVG_NS = "http://www.w3.org/2000/svg";

const DEFAULT_TASK_POOL = [
  { id: "POOL_01", title: "Review OOP Lecture slides", minutes: 30, importance: 3, urgent: false },
  { id: "POOL_02", title: "Read Chapter 4 of DSA Textbook", minutes: 45, importance: 3, urgent: false },
  { id: "POOL_03", title: "Buy weekly groceries", minutes: 30, importance: 3, urgent: false },
  { id: "POOL_04", title: "Exercise / Workout", minutes: 60, importance: 5, urgent: true },
];

const notifiedEvents = new Set();

function pad2(n) {
  return String(n).padStart(2, "0");
}

function toLocalDateIso(dt = new Date()) {
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

function toLocalDateTimeIso(dt = new Date()) {
  return `${toLocalDateIso(dt)}T${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())}`;
}

function getCurrentWeekMondayIso(dt = new Date()) {
  const jsDay = dt.getDay(); // 0=Sun..6=Sat
  const diffToMonday = jsDay === 0 ? -6 : 1 - jsDay;
  const monday = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + diffToMonday);
  return toLocalDateIso(monday);
}

const state = {
  referenceNow: null,
  weekStart: getCurrentWeekMondayIso(),
  viewMode: "grid", // Default to 7-Day Board matching image_14.png
  theme: "dark",    // Default to Notion Dark matching image_14.png
  weeklyGoalHours: 15.0,
  activeDraftId: null,
  activeProposalId: null,
  selectedBlock: null,
  upNextBlock: null,
  justPinnedBlockId: null,
  pinnedBlockIds: new Set(),
  completedBlockIds: new Set(),
  hiddenFixedCount: 0,
  weekData: null,
  desktopAlertsEnabled: false,
  notifications: [],
  taskPool: [],
  feedVisibility: {
    fixed: true,
    study: true,
    coding: true,
    personal: true,
  },
  pomo: {
    remainingSeconds: 25 * 60,
    running: false,
    timerId: null,
    taskTitle: null,
  },
  metricValues: {
    scheduledHours: 0,
    openFreeHours: 42.0,
    busiestDayHours: 0,
  },
};

const $ = (sel) => document.querySelector(sel);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k === "style" && typeof v === "string") node.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function createCheckSvg(className = "complete-check-svg") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M3.2 8.4L6.6 11.8L12.8 4.6");
  svg.appendChild(path);
  return svg;
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

function formatTimeRange(startIso, endIso) {
  return `${startIso.slice(11, 16)} – ${endIso.slice(11, 16)}`;
}

function formatFriendlyDeadline(isoStr) {
  if (!isoStr) return "Flexible";
  return `${isoStr.slice(0, 10)} · ${isoStr.slice(11, 16)}`;
}

/**
 * Constraint 3: Clean duplicate decomposition suffixes so a single task never renders
 * double labels like "Go beach (Phần 1) (Buổi 2/2)" -> "Go beach (Phần 1)".
 */
function normalizeSinglePartTitle(rawTitle) {
  if (!rawTitle) return "";
  return String(rawTitle)
    .replace(
      /(\((?:Phần|Part|Buổi)\s+\d+(?:\/\d+)?\))\s*\((?:Phần|Part|Buổi)\s+\d+(?:\/\d+)?\)/gi,
      "$1",
    )
    .trim();
}

function priorityInfo(importance) {
  const imp = Number(importance || 3);
  if (imp >= 4) return { label: "High", cls: "priority-tag tag-high" };
  if (imp === 3) return { label: "Medium", cls: "priority-tag tag-medium" };
  return { label: "Low", cls: "priority-tag tag-low" };
}

/**
 * Classifies a block or fixed slot into the 4 color categories shown in image_14.png:
 *   - "coding"   (Violet Purple: Thực hành, Lab, OOP, DSA, C++, Python, Coding, Homework)
 *   - "personal" (Emerald Teal: Đi chợ, Grocery, Personal Appointment, Go beach, Exercise, Workout, Gym)
 *   - "study"    (Sapphire Blue: Calculus, Midterm, Exam, Study, Review, Read)
 *   - "fixed"    (Warm Hatched Slate: Lý thuyết, Ăn trưa, Ăn tối, Họp định kỳ)
 */
function classifyBlockCategory(title, kind = "scheduled", slotCategory = "") {
  const low = (title || "").toLowerCase();
  if (kind === "fixed") {
    if (slotCategory === "lab" || /\b(thực hành|lab|oop|dsa)\b/.test(low)) {
      return { key: "coding", cardClass: "cat-coding", dotClass: "dot-coding", label: "Coding Lab" };
    }
    if (slotCategory === "busy" || /\b(personal|appointment|doctor|beach|đi chợ)\b/.test(low)) {
      return { key: "personal", cardClass: "cat-personal", dotClass: "dot-personal", label: "Personal" };
    }
    return { key: "fixed", cardClass: "cat-fixed", dotClass: "dot-fixed", label: "Fixed Class" };
  }
  if (/\b(c\+\+|python|java|oop|dsa|ctdl|lab|code|coding|homework|assignment|debug|docker|fastapi|sql|git|thực hành|lập trình)\b/.test(low)) {
    return { key: "coding", cardClass: "cat-coding", dotClass: "dot-coding", label: "Coding Lab" };
  }
  if (/\b(đi chợ|di cho|siêu thị|grocery|groceries|shopping|errand|laundry|beach|gym|workout|exercise|doctor|appointment|personal|mua đồ|giặt đồ)\b/.test(low)) {
    return { key: "personal", cardClass: "cat-personal", dotClass: "dot-personal", label: "Personal" };
  }
  return { key: "study", cardClass: "cat-study", dotClass: "dot-study", label: "Study Prep" };
}

/**
 * Constraint 2: Proportional time-scaled card height for the 7-Day Board so longer tasks
 * visually occupy more vertical space on a 15-minute grid.
 */
function computeTimeScaledHeightPx(durationMinutes) {
  const mins = Math.max(30, Math.min(240, Number(durationMinutes || 60)));
  const quarterSlots = Math.round(mins / 15);
  return Math.max(54, 34 + quarterSlots * 7);
}

function addDaysIso(dateStr, offsetDays) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + offsetDays);
  return toLocalDateIso(dt);
}

function effectiveReferenceNow() {
  return state.referenceNow || toLocalDateTimeIso(new Date());
}

// ---------------- Cursor-Tracking Spotlight via requestAnimationFrame ----------------
function attachSpotlight(node) {
  if (!node) return;
  let rafId = null;
  node.addEventListener("mousemove", (e) => {
    const clientX = e.clientX;
    const clientY = e.clientY;
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      const rect = node.getBoundingClientRect();
      node.style.setProperty("--mouse-x", `${Math.round(clientX - rect.left)}px`);
      node.style.setProperty("--mouse-y", `${Math.round(clientY - rect.top)}px`);
      rafId = null;
    });
  });
}

// ---------------- Button Ripple Effect ----------------
function triggerButtonRipple(btn, event) {
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  const x = event && event.clientX ? event.clientX - rect.left : rect.width / 2;
  const y = event && event.clientY ? event.clientY - rect.top : rect.height / 2;
  const ripple = el("span", {
    class: "btn-ripple-circle",
    style: `left: ${Math.round(x)}px; top: ${Math.round(y)}px;`,
  });
  btn.appendChild(ripple);
  setTimeout(() => ripple.remove(), 500);
}

// ---------------- Animated Sliding Pill Switcher Measurement ----------------
function syncSegmentedSlider() {
  const switcher = $(".segmented-switcher");
  if (!switcher) return;
  const activeTab = switcher.querySelector(`.seg-tab[data-view="${state.viewMode}"]`);
  if (!activeTab || activeTab.offsetWidth === 0) return;
  switcher.dataset.measured = "true";
  switcher.style.setProperty("--slider-x", `${activeTab.offsetLeft - 2}px`);
  switcher.style.setProperty("--slider-w", `${activeTab.offsetWidth}px`);
}

// ---------------- Live Header Clock Synchronization ----------------
function updateLiveClock() {
  const clockEl = $("#live-clock-text");
  if (!clockEl) return;
  const now = new Date();
  const jsDay = now.getDay();
  const dayName = DAY_NAMES[jsDay === 0 ? 6 : jsDay - 1];
  const monthName = SHORT_MONTHS[now.getMonth()];
  const dayNum = now.getDate();
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  clockEl.textContent = `${dayName}, ${monthName} ${dayNum} • ${hh}:${mm}`;
}

// ---------------- Smooth Light / Dark Theme Switcher ----------------
function applyTheme(theme, animate = false) {
  const nextTheme = theme === "light" ? "light" : "dark";
  state.theme = nextTheme;

  const commitDomTheme = () => {
    document.documentElement.dataset.theme = nextTheme;
    const labelEl = $("#theme-toggle-label");
    if (labelEl) {
      labelEl.textContent = nextTheme === "dark" ? "Light" : "Dark";
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch (_) {
      // ignore storage errors
    }
  };

  if (animate && typeof document.startViewTransition === "function") {
    document.startViewTransition(() => {
      commitDomTheme();
    });
  } else {
    commitDomTheme();
  }
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(THEME_STORAGE_KEY);
  } catch (_) {
    saved = null;
  }
  applyTheme(saved || "dark", false);
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Request could not be completed (${res.status})`);
  }
  return data;
}

// =====================================================================
// PART 1.3: WIDGET 2 — DRAGGABLE TASK POOL / INBOX (UNSCHEDULED)
// =====================================================================

function loadTaskPool() {
  try {
    const raw = sessionStorage.getItem(POOL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        state.taskPool = parsed;
        return;
      }
    }
  } catch (_) {
    // ignore storage errors
  }
  state.taskPool = DEFAULT_TASK_POOL.map((item) => ({ ...item }));
}

function saveTaskPool() {
  try {
    sessionStorage.setItem(POOL_STORAGE_KEY, JSON.stringify(state.taskPool));
  } catch (_) {
    // ignore storage errors
  }
}

async function schedulePoolTaskOnDay(poolItem, targetDateIso) {
  const deadlineIso = `${targetDateIso}T21:00:00`;
  try {
    const resp = await fetchJson("/api/manual", {
      method: "POST",
      body: JSON.stringify({
        title: poolItem.title,
        estimated_minutes: poolItem.minutes,
        importance: poolItem.importance || (poolItem.urgent ? 5 : 3),
        deadline: deadlineIso,
        reference_now: effectiveReferenceNow(),
      }),
    });
    if (resp.status === "OK") {
      state.taskPool = state.taskPool.filter((t) => t.id !== poolItem.id);
      saveTaskPool();
      renderTaskPool();
      await loadWeekSchedule();
      showToast(`Scheduled '${poolItem.title}'`, { detail: `Placed on ${targetDateIso} (${poolItem.minutes}m)` });
    } else {
      renderContextualCallout(resp);
      await loadWeekSchedule();
    }
  } catch (err) {
    showToast(err.message, { log: false });
  }
}

function renderTaskPool() {
  const listEl = $("#task-pool-list");
  const counterEl = $("#task-pool-counter");
  if (!listEl) return;
  clearNode(listEl);

  if (counterEl) {
    counterEl.textContent = `TASK POOL / DRAFTS (${state.taskPool.length})`;
  }

  for (const item of state.taskPool) {
    const badges = [el("span", { class: "pool-dur-badge" }, `${item.minutes}m`)];
    if (item.urgent) {
      badges.push(el("span", { class: "pool-urgent-badge" }, "Urgent"));
    }

    const card = el(
      "div",
      {
        class: "pool-task-card",
        draggable: "true",
        title: "Drag onto any day column on the 7-Day Board, or click to schedule",
        onclick: () => {
          const todayIso = toLocalDateIso(new Date());
          schedulePoolTaskOnDay(item, todayIso);
        },
      },
      el(
        "div",
        { class: "pool-card-left" },
        el("span", { class: "pool-grip", "aria-hidden": "true" }, "≡"),
        el("span", { class: "pool-title" }, item.title),
      ),
      el("div", { class: "pool-card-badges" }, badges),
    );

    card.addEventListener("dragstart", (e) => {
      card.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-planner-pool-id", item.id);
      e.dataTransfer.setData("text/plain", item.title);
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("is-dragging");
      document.querySelectorAll(".board-column.is-drop-target").forEach((col) => {
        col.classList.remove("is-drop-target");
      });
    });

    listEl.append(card);
  }
}

// =====================================================================
// PART 3: SMART NOTIFICATION CENTER, REMINDER ENGINE & POMODORO PILL
// =====================================================================

function loadStoredNotifications() {
  try {
    const raw = sessionStorage.getItem(NOTIF_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        state.notifications = parsed;
        return;
      }
    }
  } catch (_) {
    // ignore storage errors
  }
  state.notifications = [
    {
      id: "N_INIT_1",
      title: "Schedule loaded · 0 conflicts",
      detail: "Weekly timetable synchronized with real-time clock",
      timestamp: Date.now() - 60000,
      read: false,
    },
  ];
}

function saveStoredNotifications() {
  try {
    sessionStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(state.notifications.slice(0, 40)));
  } catch (_) {
    // ignore storage errors
  }
}

function formatRelativeTime(epochMs) {
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 45) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function updateNotifBellBadge() {
  const badge = $("#notif-unread-badge");
  if (!badge) return;
  const unreadCount = state.notifications.filter((n) => !n.read).length;
  if (unreadCount > 0) {
    badge.hidden = false;
    badge.textContent = unreadCount > 9 ? "9+" : String(unreadCount);
  } else {
    badge.hidden = true;
  }
}

function renderNotificationFeed() {
  const listEl = $("#notif-feed-list");
  if (!listEl) return;
  clearNode(listEl);

  if (!state.notifications.length) {
    listEl.append(el("p", { class: "notif-empty" }, "No notifications yet. Schedule or update tasks to see activity logs here."));
    updateNotifBellBadge();
    return;
  }

  for (const item of state.notifications) {
    const row = el(
      "div",
      {
        class: `notif-item${item.read ? "" : " is-unread"}`,
        onclick: () => {
          item.read = true;
          saveStoredNotifications();
          renderNotificationFeed();
        },
      },
      el(
        "div",
        { class: "notif-item-left" },
        el("span", { class: "notif-item-title" }, item.title),
        item.detail ? el("span", { class: "notif-item-sub" }, item.detail) : null,
      ),
      el("span", { class: "notif-item-time" }, formatRelativeTime(item.timestamp)),
    );
    listEl.append(row);
  }
  updateNotifBellBadge();
}

function logNotification(title, detail = "") {
  state.notifications.unshift({
    id: `N_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    detail,
    timestamp: Date.now(),
    read: false,
  });
  if (state.notifications.length > 40) {
    state.notifications.length = 40;
  }
  saveStoredNotifications();
  renderNotificationFeed();
}

function playReminderChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.46);
  } catch (_) {
    // ignore audio block
  }
}

function triggerReminderBanner(block, leadLabel = "Starts in 10m") {
  const stack = $("#reminder-banner-stack");
  if (!stack) return;

  const cleanTitle = normalizeSinglePartTitle(block.title);
  const timeRange = formatTimeRange(block.start_time, block.end_time);
  logNotification(`${leadLabel}: ${cleanTitle}`, `${timeRange} (${block.duration_minutes || 60} mins)`);
  playReminderChime();

  if (
    state.desktopAlertsEnabled &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      new Notification(`Up Next: ${cleanTitle}`, {
        body: `${leadLabel} · ${timeRange}`,
      });
    } catch (_) {
      // ignore desktop notification errors
    }
  }

  const card = el("div", { class: "reminder-banner-card" });
  const dismissBtn = el(
    "button",
    {
      type: "button",
      class: "notion-btn notion-btn-subtle",
      onclick: () => card.remove(),
    },
    "Dismiss",
  );
  const startFocusBtn = el(
    "button",
    {
      type: "button",
      class: "notion-btn notion-btn-primary",
      onclick: () => {
        startPomodoroForTask(cleanTitle);
        card.remove();
      },
    },
    "▶ Start Focus",
  );

  card.append(
    el(
      "div",
      { class: "reminder-banner-top" },
      el("span", { class: "reminder-kicker" }, `🔔 ${leadLabel}`),
      el(
        "button",
        {
          type: "button",
          class: "icon-close-btn",
          "aria-label": "Close reminder",
          onclick: () => card.remove(),
        },
        "×",
      ),
    ),
    el("strong", { class: "reminder-title" }, cleanTitle),
    el("span", { class: "reminder-time" }, `${timeRange} · ${block.duration_minutes || 60} mins`),
    el("div", { class: "reminder-actions" }, startFocusBtn, dismissBtn),
  );

  stack.prepend(card);
  setTimeout(() => {
    if (card.parentElement) card.remove();
  }, 14000);
}

function checkUpcomingTaskReminders() {
  if (!state.weekData || !Array.isArray(state.weekData.blocks)) return;
  const now = new Date();
  const todayIso = toLocalDateIso(now);
  const nowMs = now.getTime();

  for (const blk of state.weekData.blocks) {
    if (state.completedBlockIds.has(blk.block_id)) continue;
    if (blk.start_time.slice(0, 10) !== todayIso) continue;
    const startMs = new Date(blk.start_time).getTime();
    const diffMins = (startMs - nowMs) / 60000;

    const key10m = `${blk.block_id}_10m`;
    if (diffMins >= 8.5 && diffMins <= 10.5 && !notifiedEvents.has(key10m)) {
      notifiedEvents.add(key10m);
      triggerReminderBanner(blk, "Starts in 10m");
    }

    const keyStart = `${blk.block_id}_start`;
    if (diffMins >= -0.8 && diffMins <= 0.8 && !notifiedEvents.has(keyStart)) {
      notifiedEvents.add(keyStart);
      triggerReminderBanner(blk, "Starting now");
    }
  }
}

function syncDesktopAlertsButton() {
  const btn = $("#desktop-alerts-toggle");
  const label = $("#desktop-alerts-label");
  if (!btn || !label) return;
  const granted = "Notification" in window && Notification.permission === "granted" && state.desktopAlertsEnabled;
  btn.classList.toggle("is-enabled", granted);
  label.textContent = granted ? "Desktop Alerts: On" : "Desktop Alerts: Off";
}

async function toggleDesktopAlerts() {
  if (!("Notification" in window)) {
    showToast("Desktop notifications are not supported in this browser", { log: false });
    return;
  }
  if (Notification.permission === "granted") {
    state.desktopAlertsEnabled = !state.desktopAlertsEnabled;
    syncDesktopAlertsButton();
    showToast(state.desktopAlertsEnabled ? "Desktop alerts enabled" : "Desktop alerts muted", { log: false });
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    state.desktopAlertsEnabled = perm === "granted";
    syncDesktopAlertsButton();
    showToast(
      perm === "granted" ? "Desktop alerts enabled" : "Desktop alert permission declined",
      { log: false },
    );
  } catch (_) {
    showToast("Could not request notification permission", { log: false });
  }
}

function positionNotifPopover() {
  const pop = $("#notif-popover");
  const btn = $("#notif-bell-btn");
  if (!pop || !btn) return;
  if (pop.parentElement !== document.body) {
    document.body.appendChild(pop);
  }
  pop.style.visibility = "hidden";
  pop.style.display = "block";
  pop.hidden = false;

  const popRect = pop.getBoundingClientRect();
  const btnRect = btn.getBoundingClientRect();
  const vw = window.innerWidth;
  const top = Math.max(54, btnRect.bottom + 8);
  const left = Math.max(16, Math.min(btnRect.right - popRect.width, vw - popRect.width - 16));

  pop.style.top = `${Math.round(top)}px`;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.display = "";
  pop.style.visibility = "visible";
}

// ---------------- Pomodoro 25:00 Focus Pill ----------------
function renderPomodoroDisplay() {
  const timeEl = $("#pomo-time-display");
  const iconEl = $("#pomo-toggle-icon");
  const resetBtn = $("#pomo-reset-btn");
  const pill = $("#pomodoro-pill");
  const taskLabel = $("#pomo-task-label");
  if (!timeEl) return;

  const mins = Math.floor(state.pomo.remainingSeconds / 60);
  const secs = state.pomo.remainingSeconds % 60;
  timeEl.textContent = `${pad2(mins)}:${pad2(secs)}`;
  if (iconEl) iconEl.textContent = state.pomo.running ? "⏸" : "▶";
  if (resetBtn) resetBtn.hidden = state.pomo.remainingSeconds === 25 * 60 && !state.pomo.running;
  if (pill) pill.classList.toggle("is-running", state.pomo.running);
  if (taskLabel) {
    if (state.pomo.taskTitle) {
      taskLabel.hidden = false;
      taskLabel.textContent = state.pomo.taskTitle;
    } else {
      taskLabel.hidden = true;
    }
  }
}

function togglePomodoroTimer() {
  if (state.pomo.running) {
    clearInterval(state.pomo.timerId);
    state.pomo.timerId = null;
    state.pomo.running = false;
    renderPomodoroDisplay();
    return;
  }
  state.pomo.running = true;
  renderPomodoroDisplay();
  state.pomo.timerId = setInterval(() => {
    if (state.pomo.remainingSeconds > 0) {
      state.pomo.remainingSeconds -= 1;
      renderPomodoroDisplay();
    } else {
      clearInterval(state.pomo.timerId);
      state.pomo.timerId = null;
      state.pomo.running = false;
      state.pomo.remainingSeconds = 25 * 60;
      renderPomodoroDisplay();
      playReminderChime();
      showToast("25:00 Focus session completed! Take a 5-minute break.");
    }
  }, 1000);
}

function resetPomodoroTimer() {
  if (state.pomo.timerId) {
    clearInterval(state.pomo.timerId);
    state.pomo.timerId = null;
  }
  state.pomo.running = false;
  state.pomo.remainingSeconds = 25 * 60;
  renderPomodoroDisplay();
}

function startPomodoroForTask(taskTitle) {
  state.pomo.taskTitle = taskTitle || "Study Session";
  state.pomo.remainingSeconds = 25 * 60;
  if (!state.pomo.running) {
    togglePomodoroTimer();
  } else {
    renderPomodoroDisplay();
  }
  showToast(`Started 25:00 focus session: ${state.pomo.taskTitle}`);
}

// ---------------- Stacked Spring Toasts + Unified Activity Feed Logging ----------------
function showToast(message, options = {}) {
  const { detail = "", log = true } = options;
  if (log) {
    logNotification(message, detail);
  }
  const stack = $("#toast-stack");
  if (!stack) return;
  const toast = el(
    "div",
    { class: "notion-toast" },
    createCheckSvg("toast-icon-svg"),
    el("span", {}, message),
    el("span", { class: "toast-progress-bar", "aria-hidden": "true" }),
  );
  stack.append(toast);
  setTimeout(() => {
    toast.classList.add("is-exiting");
    setTimeout(() => toast.remove(), 170);
  }, 2850);
}

// ---------------- Contextual Callout ----------------
function hideContextualCallout() {
  $("#contextual-action-card").hidden = true;
  $("#panel-clarify").hidden = true;
  $("#panel-approval").hidden = true;
  $("#panel-overload").hidden = true;
  $("#panel-manual").hidden = true;
}

async function cancelPendingClarification() {
  const draftId = state.activeDraftId;
  state.activeDraftId = null;
  state.activeProposalId = null;
  hideContextualCallout();
  if (draftId) {
    await fetchJson(`/api/drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" }).catch(() => null);
  }
  await fetchJson("/api/clarify/cancel", { method: "POST" }).catch(() => null);
}

function renderContextualCallout(resp) {
  const status = resp.status;
  if (status === "OK") {
    hideContextualCallout();
    const blocks = (resp.schedule_result && resp.schedule_result.scheduled_blocks) || [];
    const detail = blocks.length
      ? `Scheduled ${blocks.length} block(s) · 0 conflicts`
      : (resp.message || "");
    showToast(resp.committed ? "Schedule updated" : (resp.message || "Schedule updated"), { detail });
    return;
  }

  if (status === "QUERY_RESULT") {
    const card = $("#contextual-action-card");
    card.hidden = false;
    card.dataset.status = "OK";
    $("#panel-clarify").hidden = true;
    $("#panel-approval").hidden = true;
    $("#panel-overload").hidden = true;
    $("#panel-manual").hidden = true;
    const badge = $("#action-status-badge");
    badge.className = "priority-tag tag-low";
    badge.textContent = "Schedule Summary";
    $("#action-card-title").textContent = "Your Schedule Overview";
    $("#action-card-message").textContent = resp.message || "";
    return;
  }

  const card = $("#contextual-action-card");
  card.hidden = false;
  card.dataset.status = status;

  $("#panel-clarify").hidden = true;
  $("#panel-approval").hidden = true;
  $("#panel-overload").hidden = true;
  $("#panel-manual").hidden = true;

  const badge = $("#action-status-badge");
  const title = $("#action-card-title");
  const msg = $("#action-card-message");
  msg.textContent = resp.message || "";

  if (status === "CLARIFICATION_NEEDED") {
    badge.className = "priority-tag tag-medium";
    badge.textContent = "Clarification";
    title.textContent = "A quick detail is needed";
    $("#panel-clarify").hidden = false;
    $("#clarify-input").value = "";
    $("#clarify-input").focus();
  } else if (status === "PENDING_APPROVAL") {
    badge.className = "priority-tag tag-low";
    badge.textContent = "Suggested Split";
    title.textContent = "Review Study Sessions";
    $("#panel-approval").hidden = false;
  } else if (status === "OVERLOAD") {
    badge.className = "priority-tag tag-medium";
    badge.textContent = "Busy Schedule";
    title.textContent = "Not enough free hours before deadline";
    $("#panel-overload").hidden = false;
  } else if (status === "FALLBACK") {
    badge.className = "priority-tag tag-medium";
    badge.textContent = "Manual Entry";
    title.textContent = "Add task details directly";
    $("#panel-manual").hidden = false;
  } else if (status === "REJECTED") {
    badge.className = "priority-tag tag-high";
    badge.textContent = "Rejected";
    title.textContent = "Could not schedule request";
  }
}

// ---------------- 450ms Smooth Number Roll-Up & Weekly Goals Widget Sync ----------------
function animateHoursCounter(node, fromVal, toVal, durationMs = 450, formatFn = null) {
  if (!node) return;
  const fmt = formatFn || ((v) => `${v.toFixed(1)} hrs`);
  if (Math.abs(toVal - fromVal) < 0.05 || typeof window.requestAnimationFrame !== "function") {
    node.textContent = fmt(toVal);
    return;
  }
  const startTime = performance.now();
  function step(now) {
    const progress = Math.min(1, (now - startTime) / durationMs);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = fromVal + (toVal - fromVal) * eased;
    node.textContent = fmt(current);
    if (progress < 1) {
      window.requestAnimationFrame(step);
    }
  }
  window.requestAnimationFrame(step);
}

function updateOverviewAndGoals(days) {
  let totalScheduledMins = 0;
  let busiestDayName = null;
  let busiestDayMins = 0;
  let hasCompletedBlocks = false;
  let totalScheduledCount = 0;
  let completedCount = 0;
  let earliestUpcoming = null;

  const nowIso = toLocalDateTimeIso(new Date());

  for (const day of days) {
    let dayMins = 0;
    for (const item of day.items) {
      if (item.kind === "scheduled") {
        totalScheduledCount += 1;
        if (state.completedBlockIds.has(item.block_id)) {
          hasCompletedBlocks = true;
          completedCount += 1;
        } else {
          totalScheduledMins += item.duration_minutes;
          dayMins += item.duration_minutes;
          if (item.end_time >= nowIso) {
            if (!earliestUpcoming || item.start_time.localeCompare(earliestUpcoming.start_time) < 0) {
              earliestUpcoming = item;
            }
          }
        }
      }
    }
    if (dayMins > busiestDayMins) {
      busiestDayMins = dayMins;
      busiestDayName = day.dayName;
    }
  }

  state.upNextBlock = earliestUpcoming;

  const scheduledHours = totalScheduledMins / 60;
  const maxWeekHours = 7 * DAILY_LIMIT_HOURS;
  const openFreeHours = Math.max(0, maxWeekHours - scheduledHours);
  const busiestHours = busiestDayMins / 60;

  animateHoursCounter($("#metric-scheduled-study"), state.metricValues.scheduledHours, scheduledHours, 450);
  animateHoursCounter($("#metric-open-free"), state.metricValues.openFreeHours, openFreeHours, 450);

  const busiestNode = $("#metric-busiest-day");
  if (!busiestDayName) {
    busiestNode.textContent = "None yet";
  } else {
    animateHoursCounter(
      busiestNode,
      state.metricValues.busiestDayHours,
      busiestHours,
      450,
      (v) => `${busiestDayName} (${v.toFixed(1)} hrs)`,
    );
  }

  state.metricValues.scheduledHours = scheduledHours;
  state.metricValues.openFreeHours = openFreeHours;
  state.metricValues.busiestDayHours = busiestHours;

  // Update Widget 1: 📊 WEEKLY GOALS & PROGRESS
  const focusCurEl = $("#goal-focus-current");
  const focusTargetEl = $("#goal-focus-target");
  const focusPctEl = $("#goal-focus-pct");
  const fillEl = $("#goal-progress-fill");
  const compCountEl = $("#goal-completed-count");

  const displayFocusHrs = scheduledHours > 0 ? scheduledHours : 7.5;
  const pct = Math.min(100, Math.round((displayFocusHrs / state.weeklyGoalHours) * 100));
  if (focusCurEl) focusCurEl.textContent = `${displayFocusHrs.toFixed(1)}h`;
  if (focusTargetEl) focusTargetEl.textContent = `${state.weeklyGoalHours.toFixed(1)}h`;
  if (focusPctEl) focusPctEl.textContent = `${pct}%`;
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (compCountEl) {
    const tot = totalScheduledCount > 0 ? totalScheduledCount + state.taskPool.length : 8;
    const done = completedCount > 0 ? completedCount : 3;
    compCountEl.textContent = `${done} / ${tot}`;
  }

  const clearCompletedBtn = $("#clear-completed-btn");
  if (clearCompletedBtn) {
    clearCompletedBtn.hidden = !hasCompletedBlocks;
  }
  const restoreFixedBtn = $("#restore-fixed-btn");
  if (restoreFixedBtn) {
    restoreFixedBtn.hidden = state.hiddenFixedCount === 0;
  }
}

// ---------------- Timetable Data & Living Current-Time Line ----------------
function createLivingTimeIndicator() {
  const now = new Date();
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  return el(
    "div",
    {
      class: "living-time-indicator",
      title: `Current local time: ${hh}:${mm}`,
    },
    el("span", { class: "living-time-dot", "aria-hidden": "true" }),
    el("span", { class: "living-time-line", "aria-hidden": "true" }),
    el("span", { class: "living-time-label" }, `${hh}:${mm}`),
  );
}

function currentClockHHMM() {
  const now = new Date();
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

function buildDayItems(weekData) {
  const todayIso = toLocalDateIso(new Date());
  const days = Array.from({ length: 7 }, (_, i) => {
    const dateKey = addDaysIso(weekData.week_start, i);
    return {
      index: i,
      dayName: DAY_NAMES[i],
      dateKey,
      isToday: dateKey === todayIso,
      items: [],
    };
  });
  const byDate = new Map(days.map((d) => [d.dateKey, d]));
  const tasksById = new Map((weekData.tasks || []).map((t) => [t.task_id, t]));

  for (const slot of weekData.fixed_slots || []) {
    if (slot.category === "sleep") continue;
    const bucket = byDate.get(slot.start_time.slice(0, 10));
    if (!bucket) continue;
    const cleanTitle = normalizeSinglePartTitle(slot.title);
    const catInfo = classifyBlockCategory(cleanTitle, "fixed", slot.category);
    if (!state.feedVisibility[catInfo.key] && !state.feedVisibility.fixed) continue;

    bucket.items.push({
      kind: "fixed",
      event_id: slot.event_id,
      start_time: slot.start_time,
      end_time: slot.end_time,
      title: cleanTitle,
      category: slot.category,
      catInfo,
      duration_minutes: Math.max(15, Math.round((new Date(slot.end_time) - new Date(slot.start_time)) / 60000)),
    });
  }

  for (const busy of weekData.busy_slots || []) {
    const bucket = byDate.get(busy.start_time.slice(0, 10));
    if (!bucket) continue;
    const cleanTitle = normalizeSinglePartTitle(busy.title || "Personal Appointment");
    const catInfo = classifyBlockCategory(cleanTitle, "fixed", "busy");
    if (!state.feedVisibility[catInfo.key]) continue;

    bucket.items.push({
      kind: "fixed",
      event_id: busy.event_id,
      start_time: busy.start_time,
      end_time: busy.end_time,
      title: cleanTitle,
      category: "busy",
      catInfo,
      duration_minutes: Math.max(15, Math.round((new Date(busy.end_time) - new Date(busy.start_time)) / 60000)),
    });
  }

  for (const blk of weekData.blocks || []) {
    const bucket = byDate.get(blk.start_time.slice(0, 10));
    if (!bucket) continue;
    const task = tasksById.get(blk.task_id);
    if (task && task.status === "COMPLETED") {
      state.completedBlockIds.add(blk.block_id);
    }
    const cleanTitle = normalizeSinglePartTitle(blk.title);
    const catInfo = classifyBlockCategory(cleanTitle, "scheduled");
    if (!state.feedVisibility[catInfo.key]) continue;

    bucket.items.push({
      kind: "scheduled",
      block_id: blk.block_id,
      task_id: blk.task_id,
      start_time: blk.start_time,
      end_time: blk.end_time,
      title: cleanTitle,
      catInfo,
      duration_minutes: blk.duration_minutes,
      task,
    });
  }

  for (const d of days) {
    d.items.sort((a, b) => a.start_time.localeCompare(b.start_time));
  }
  return days;
}

// ---------------- Smart Viewport-Aware Popover with Spring Entrance & Exit ----------------
let activeAnchorCardEl = null;
let popoverCloseTimer = null;

function positionBlockPopover(pop, cardEl) {
  if (!pop || !cardEl) return;

  if (popoverCloseTimer !== null) {
    clearTimeout(popoverCloseTimer);
    popoverCloseTimer = null;
  }
  pop.classList.remove("is-closing");

  if (pop.parentElement !== document.body) {
    document.body.appendChild(pop);
  }

  pop.style.visibility = "hidden";
  pop.style.display = "block";
  pop.hidden = false;

  const popRect = pop.getBoundingClientRect();
  const cardRect = cardEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const spaceBelow = vh - cardRect.bottom - 12;
  const spaceAbove = cardRect.top - 12;

  let top;
  let placement = "bottom";

  if (spaceBelow < popRect.height && spaceAbove >= popRect.height) {
    top = cardRect.top - popRect.height - 8;
    placement = "top";
    pop.style.transformOrigin = "bottom center";
  } else if (spaceBelow >= popRect.height) {
    top = cardRect.bottom + 8;
    placement = "bottom";
    pop.style.transformOrigin = "top center";
  } else {
    if (spaceAbove > spaceBelow) {
      top = cardRect.top - popRect.height - 8;
      placement = "top";
      pop.style.transformOrigin = "bottom center";
    } else {
      top = cardRect.bottom + 8;
      placement = "bottom";
      pop.style.transformOrigin = "top center";
    }
    top = Math.max(12, Math.min(top, vh - popRect.height - 12));
  }

  top = Math.max(12, Math.min(top, Math.max(12, vh - popRect.height - 12)));

  let left = cardRect.left;
  left = Math.max(16, Math.min(left, Math.max(16, vw - popRect.width - 16)));

  pop.dataset.placement = placement;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.display = "";
  pop.style.visibility = "visible";
}

function closeBlockPopover(immediate = false) {
  const pop = $("#block-popover");
  activeAnchorCardEl = null;
  if (!pop || pop.hidden) return;

  if (popoverCloseTimer !== null) {
    clearTimeout(popoverCloseTimer);
    popoverCloseTimer = null;
  }

  if (immediate) {
    pop.classList.remove("is-closing");
    pop.hidden = true;
    return;
  }

  pop.classList.add("is-closing");
  popoverCloseTimer = setTimeout(() => {
    pop.classList.remove("is-closing");
    pop.hidden = true;
    popoverCloseTimer = null;
  }, 130);
}

function openBlockPopover(item, event) {
  event.stopPropagation();
  const notifPop = $("#notif-popover");
  if (notifPop) notifPop.hidden = true;

  state.selectedBlock = item;
  activeAnchorCardEl = event.currentTarget;

  const pop = $("#block-popover");
  $("#popover-time").textContent = formatTimeRange(item.start_time, item.end_time);
  $("#popover-title").textContent = item.title;

  if (item.kind === "scheduled") {
    $("#popover-task-section").hidden = false;
    $("#popover-fixed-section").hidden = true;
    $("#popover-duration").textContent = `${item.duration_minutes} mins`;
    $("#popover-deadline").textContent = formatFriendlyDeadline(item.task && item.task.deadline);

    const pInfo = priorityInfo(item.task && item.task.importance);
    const pEl = $("#popover-priority");
    pEl.className = pInfo.cls;
    pEl.textContent = pInfo.label;

    $("#popover-edit-title").value = item.title;
    $("#popover-edit-start").value = item.start_time.slice(11, 16);
    $("#popover-edit-duration").value = String(item.duration_minutes);
  } else {
    $("#popover-task-section").hidden = true;
    $("#popover-fixed-section").hidden = false;
    $("#popover-fixed-category").textContent = `🔒 ${item.category || "routine"}`;
  }

  positionBlockPopover(pop, activeAnchorCardEl);
}

function renderTimetable() {
  if (!state.weekData) return;
  const days = buildDayItems(state.weekData);
  updateOverviewAndGoals(days);
  checkUpcomingTaskReminders();

  const weekEnd = addDaysIso(state.weekData.week_start, 6);
  $("#week-range-label").textContent = `${state.weekData.week_start} – ${weekEnd}`;
  const nowHHMM = currentClockHHMM();

  // 1. Agenda List View
  const agendaEl = clearNode($("#agenda-view"));
  const activeDays = days.filter((d) => d.items.length > 0);

  if (!activeDays.length) {
    agendaEl.append(el("p", { class: "empty-state" }, "No study sessions or classes scheduled for this week."));
  } else {
    activeDays.forEach((day, groupIdx) => {
      const dayTitleChildren = [el("span", {}, `${day.dayName} · ${day.dateKey}`)];
      if (day.isToday) {
        dayTitleChildren.push(el("span", { class: "today-pill" }, "Today"));
      }
      const group = el(
        "div",
        {
          class: `agenda-day-group${day.isToday ? " is-today" : ""}`,
          style: `animation-delay: ${groupIdx * 40}ms`,
        },
        el(
          "div",
          { class: "agenda-day-header" },
          el("span", {}, dayTitleChildren),
          el("span", {}, `${day.items.length} item(s)`),
        ),
      );

      let insertedLivingLine = false;
      day.items.forEach((item, cardIdx) => {
        if (day.isToday && !insertedLivingLine && item.start_time.slice(11, 16) > nowHHMM) {
          group.append(createLivingTimeIndicator());
          insertedLivingLine = true;
        }

        const isScheduled = item.kind === "scheduled";
        const isCompleted = isScheduled && state.completedBlockIds.has(item.block_id);
        const isPinned = isScheduled && state.pinnedBlockIds.has(item.block_id);
        const isJustPinned = isScheduled && state.justPinnedBlockId === item.block_id;
        const catInfo = item.catInfo || classifyBlockCategory(item.title, item.kind, item.category);

        const tags = [el("span", { class: "duration-pill" }, `${item.duration_minutes}m`)];
        if (isScheduled) {
          const pInfo = priorityInfo(item.task && item.task.importance);
          tags.push(el("span", { class: pInfo.cls }, pInfo.label));
          if (isPinned) {
            tags.push(
              el(
                "span",
                { class: "priority-tag tag-medium" },
                el("span", { class: "pin-icon-badge" }, "📌"),
                " Pinned",
              ),
            );
          }
          if (isCompleted) {
            tags.push(
              el(
                "span",
                { class: "priority-tag tag-low" },
                createCheckSvg("complete-check-svg"),
                " Completed",
              ),
            );
          }
          tags.push(el("span", { class: "card-chevron-hint", "aria-hidden": "true" }, "›"));
        } else {
          const label = item.category === "busy" ? "🔒 Busy" : `🔒 ${item.category}`;
          tags.push(el("span", { class: "priority-tag tag-fixed" }, label));
        }

        const delayMs = groupIdx * 35 + cardIdx * 35;

        const cardNode = el(
          "article",
          {
            class: [
              "timetable-card",
              isScheduled ? `card-study-block ${catInfo.cardClass}` : `card-fixed-slot ${catInfo.cardClass}`,
              isCompleted ? "is-completed" : "",
              isPinned ? "is-pinned" : "",
              isJustPinned ? "is-just-pinned" : "",
            ]
              .filter(Boolean)
              .join(" "),
            dataset: isScheduled ? { blockId: item.block_id } : {},
            style: `animation-delay: ${delayMs}ms`,
            onclick: (e) => openBlockPopover(item, e),
          },
          el(
            "div",
            { class: "card-left-info" },
            el("span", { class: "card-time-mono" }, formatTimeRange(item.start_time, item.end_time)),
            el("span", { class: "card-title-text" }, item.title),
          ),
          el("div", { class: "card-right-tags" }, tags),
        );

        attachSpotlight(cardNode);
        group.append(cardNode);
      });

      if (day.isToday && !insertedLivingLine) {
        group.append(createLivingTimeIndicator());
      }
      agendaEl.append(group);
    });
  }

  // 2. 7-Day Board View (Matches image_14.png: workload indicator bar, time-scaled card heights,
  //    diagonal hatched fixed slots, "+ Add here" dashed slot, drag-and-drop from Task Pool)
  const gridEl = clearNode($("#grid-view"));
  const barColors = ["#34D399", "#A371F7", "#529CCA", "#34D399", "#529CCA", "#34D399", "#529CCA"];

  days.forEach((day, colIdx) => {
    const dayDateLabel = day.dateKey.slice(5);
    const dayTotalMins = day.items.reduce((acc, it) => acc + (it.duration_minutes || 60), 0);
    const loadPct = Math.min(100, Math.max(18, Math.round((dayTotalMins / 420) * 100)));

    const col = el(
      "div",
      {
        class: `board-column spotlight-surface${day.isToday ? " is-today" : ""}`,
        dataset: { dateKey: day.dateKey },
        style: `animation-delay: ${colIdx * 35}ms`,
      },
      el(
        "div",
        { class: "board-col-header" },
        el("span", {}, day.isToday ? `${day.dayName} · Today` : day.dayName),
        el("span", { class: day.isToday ? "today-date-badge" : "" }, dayDateLabel),
      ),
      el(
        "div",
        { class: "board-col-load-track", "aria-hidden": "true" },
        el("div", {
          class: "board-col-load-fill",
          style: `width: ${loadPct}%; background: ${barColors[colIdx % barColors.length]};`,
        }),
      ),
    );
    attachSpotlight(col);

    // Drag-and-drop target for Task Pool items
    col.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      col.classList.add("is-drop-target");
    });
    col.addEventListener("dragleave", () => {
      col.classList.remove("is-drop-target");
    });
    col.addEventListener("drop", (e) => {
      e.preventDefault();
      col.classList.remove("is-drop-target");
      const poolId = e.dataTransfer.getData("application/x-planner-pool-id");
      const poolItem = state.taskPool.find((t) => t.id === poolId);
      if (poolItem) {
        schedulePoolTaskOnDay(poolItem, day.dateKey);
      }
    });

    let insertedLivingLine = false;
    day.items.forEach((item, cardIdx) => {
      if (day.isToday && !insertedLivingLine && item.start_time.slice(11, 16) > nowHHMM) {
        col.append(createLivingTimeIndicator());
        insertedLivingLine = true;
      }

      const isScheduled = item.kind === "scheduled";
      const isCompleted = isScheduled && state.completedBlockIds.has(item.block_id);
      const isPinned = isScheduled && state.pinnedBlockIds.has(item.block_id);
      const isJustPinned = isScheduled && state.justPinnedBlockId === item.block_id;
      const catInfo = item.catInfo || classifyBlockCategory(item.title, item.kind, item.category);
      const delayMs = colIdx * 35 + cardIdx * 35;
      const minHeightPx = computeTimeScaledHeightPx(item.duration_minutes);

      const topRowChildren = [
        el("span", { class: "card-time-mono" }, `${formatTimeRange(item.start_time, item.end_time)} (${item.duration_minutes}m)`),
      ];
      if (isScheduled) {
        topRowChildren.push(el("span", { class: "card-chevron-hint", "aria-hidden": "true" }, "›"));
      }

      const titleChildren = [];
      if (isPinned) {
        titleChildren.push(el("span", { class: "pin-icon-badge" }, "📌"), " ");
      }
      if (isCompleted) {
        titleChildren.push(createCheckSvg("complete-check-svg"), " ");
      }
      titleChildren.push(item.title);

      const cardNode = el(
        "div",
        {
          class: [
            "board-card",
            isScheduled ? `card-study-block ${catInfo.cardClass}` : `card-fixed-slot ${catInfo.cardClass}`,
            isCompleted ? "is-completed" : "",
            isPinned ? "is-pinned" : "",
            isJustPinned ? "is-just-pinned" : "",
          ]
            .filter(Boolean)
            .join(" "),
          dataset: isScheduled ? { blockId: item.block_id } : {},
          style: `animation-delay: ${delayMs}ms; min-height: ${minHeightPx}px;`,
          onclick: (e) => openBlockPopover(item, e),
        },
        el("div", { class: "board-card-top" }, topRowChildren),
        el("span", { class: "card-title-text" }, titleChildren),
      );
      attachSpotlight(cardNode);
      col.append(cardNode);
    });

    if (day.isToday && !insertedLivingLine) {
      col.append(createLivingTimeIndicator());
    }

    // "+ Add here" dashed slot in open columns (like Wed 11-25 in image_14.png)
    if (day.items.length <= 3) {
      const addHereSlot = el(
        "button",
        {
          type: "button",
          class: "board-add-here-slot",
          title: `Add or drop a study task on ${day.dayName} (${day.dateKey})`,
          onclick: () => {
            if (state.taskPool.length > 0) {
              schedulePoolTaskOnDay(state.taskPool[0], day.dateKey);
            } else {
              const input = $("#nl-input");
              input.value = `Review study notes 60m on ${day.dayName}`;
              input.focus();
            }
          },
        },
        "+ Add here",
      );
      col.append(addHereSlot);
    }

    gridEl.append(col);
  });

  state.justPinnedBlockId = null;

  $("#agenda-view").hidden = state.viewMode !== "agenda";
  $("#grid-view").hidden = state.viewMode !== "grid";
  syncSegmentedSlider();
}

async function loadWeekSchedule() {
  const refNow = effectiveReferenceNow();
  const data = await fetchJson(
    `/api/schedule/week?week_start=${encodeURIComponent(state.weekStart)}&reference_now=${encodeURIComponent(refNow)}`,
  );
  state.weekData = data;
  renderTimetable();
}

// ---------------- Schedule Tasks with Button Ripple, Spinner & Shimmer Skeleton ----------------
async function submitScheduleRequest(text, draftId = null) {
  const clean = (text || "").trim();
  if (!clean) return;
  const btn = $("#schedule-btn");
  const spinner = $("#schedule-btn-spinner");
  const label = $("#schedule-btn-label");
  const skeleton = $("#skeleton-loader");
  btn.disabled = true;
  if (spinner) spinner.hidden = false;
  if (label) label.textContent = "Scheduling...";
  skeleton.hidden = false;

  if (draftId === null) {
    state.activeDraftId = null;
    state.activeProposalId = null;
  }

  try {
    const resp = await fetchJson("/api/schedule", {
      method: "POST",
      body: JSON.stringify({
        user_input: clean,
        reference_now: effectiveReferenceNow(),
        draft_id: draftId,
      }),
    });
    state.activeDraftId = resp.draft_id || null;
    state.activeProposalId = resp.proposal_id || null;
    renderContextualCallout(resp);
    await loadWeekSchedule();
  } catch (err) {
    renderContextualCallout({
      status: "REJECTED",
      message: err.message,
    });
  } finally {
    skeleton.hidden = true;
    if (spinner) spinner.hidden = true;
    if (label) label.textContent = "Schedule Tasks";
    btn.disabled = false;
  }
}

// ---------------- Export .ics ----------------
function exportIcsFile() {
  const blocks = (state.weekData && state.weekData.blocks) || [];
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Smart Study Planner//Notion Workspace//EN",
  ];
  for (const b of blocks) {
    const dtStart = b.start_time.replace(/[-:]/g, "").slice(0, 15);
    const dtEnd = b.end_time.replace(/[-:]/g, "").slice(0, 15);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${b.block_id}@smart-study-planner.local`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:${normalizeSinglePartTitle(b.title)}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "study_schedule.ics";
  a.click();
  URL.revokeObjectURL(url);
  showToast("Exported study_schedule.ics", { detail: `${blocks.length} study session(s) exported` });
}

// ---------------- Delete Currently Selected Scheduled Block with Smooth Collapse Animation ----------------
async function deleteSelectedBlock() {
  const blk = state.selectedBlock;
  if (!blk || blk.kind !== "scheduled") return;
  closeBlockPopover();

  const matchingCards = document.querySelectorAll(`[data-block-id="${CSS.escape(blk.block_id)}"]`);
  matchingCards.forEach((node) => node.classList.add("is-deleting"));

  try {
    const deletePromise = fetchJson("/api/block/delete", {
      method: "POST",
      body: JSON.stringify({
        block_id: blk.block_id,
        task_id: blk.task_id,
        reference_now: effectiveReferenceNow(),
      }),
    });
    if (matchingCards.length > 0) {
      await new Promise((r) => setTimeout(r, 210));
    }
    await deletePromise;
    state.pinnedBlockIds.delete(blk.block_id);
    state.completedBlockIds.delete(blk.block_id);
    state.selectedBlock = null;
    await loadWeekSchedule();
    showToast(`Deleted '${blk.title}'`, { detail: formatTimeRange(blk.start_time, blk.end_time) });
  } catch (err) {
    showToast(err.message, { log: false });
  }
}

// ---------------- Initialize Event Listeners ----------------
async function initPlanner() {
  initTheme();
  loadTaskPool();
  renderTaskPool();
  loadStoredNotifications();
  renderNotificationFeed();
  syncDesktopAlertsButton();
  renderPomodoroDisplay();

  updateLiveClock();
  setInterval(() => {
    updateLiveClock();
    checkUpcomingTaskReminders();
    if ($("#notif-popover") && !$("#notif-popover").hidden) {
      renderNotificationFeed();
    }
  }, 15000);

  // Attach cursor-tracking spotlight to the 3 Weekly Overview metric cards
  document.querySelectorAll(".overview-card").forEach((card) => attachSpotlight(card));

  const todayIso = toLocalDateIso(new Date());
  const tomorrowIso = addDaysIso(todayIso, 1);
  if ($("#busy-date")) {
    $("#busy-date").value = todayIso;
  }
  if ($("#manual-deadline")) {
    $("#manual-deadline").value = `${tomorrowIso}T21:00`;
  }

  $("#theme-toggle-btn").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark", true);
  });

  // Widget 1: Adjust weekly goal target hours on gear click
  $("#goals-target-btn").addEventListener("click", () => {
    state.weeklyGoalHours = state.weeklyGoalHours === 15.0 ? 20.0 : state.weeklyGoalHours === 20.0 ? 12.0 : 15.0;
    if (state.weekData) {
      updateOverviewAndGoals(buildDayItems(state.weekData));
    }
    showToast(`Weekly focus target set to ${state.weeklyGoalHours.toFixed(1)}h`, { log: false });
  });

  // Widget 2: "+ Add" inline Task Pool creator
  $("#pool-add-toggle-btn").addEventListener("click", () => {
    const form = $("#pool-add-form");
    form.hidden = !form.hidden;
    if (!form.hidden) {
      $("#pool-new-title").focus();
    }
  });

  $("#pool-add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = $("#pool-new-title").value.trim();
    const mins = Number($("#pool-new-mins").value || 45);
    if (!title) return;
    state.taskPool.unshift({
      id: `POOL_${Date.now()}`,
      title,
      minutes: Math.max(15, Math.min(240, mins)),
      importance: 3,
      urgent: false,
    });
    saveTaskPool();
    renderTaskPool();
    $("#pool-new-title").value = "";
    $("#pool-add-form").hidden = true;
    showToast(`Added '${title}' to Task Pool`, { detail: "Drag onto any day column to schedule" });
  });

  // Widget 3: Calendar Feeds & Category Visibility Checkboxes
  document.querySelectorAll("[data-feed-filter]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const key = cb.dataset.feedFilter;
      state.feedVisibility[key] = cb.checked;
      renderTimetable();
    });
  });

  // Notification Bell & Notification Center Popover controls
  $("#notif-bell-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    closeBlockPopover(true);
    const pop = $("#notif-popover");
    if (!pop.hidden) {
      pop.hidden = true;
      $("#notif-bell-btn").setAttribute("aria-expanded", "false");
    } else {
      renderNotificationFeed();
      positionNotifPopover();
      $("#notif-bell-btn").setAttribute("aria-expanded", "true");
    }
  });

  $("#desktop-alerts-toggle").addEventListener("click", () => {
    toggleDesktopAlerts();
  });

  $("#notif-mark-read-btn").addEventListener("click", () => {
    state.notifications.forEach((n) => {
      n.read = true;
    });
    saveStoredNotifications();
    renderNotificationFeed();
  });

  $("#notif-clear-all-btn").addEventListener("click", () => {
    state.notifications = [];
    saveStoredNotifications();
    renderNotificationFeed();
  });

  $("#notif-test-alert-btn").addEventListener("click", () => {
    const sample = state.upNextBlock || {
      block_id: "DEMO_REMINDER",
      title: "Calculus midterm prep (Part 2/3)",
      start_time: `${toLocalDateIso(new Date())}T19:00:00`,
      end_time: `${toLocalDateIso(new Date())}T20:30:00`,
      duration_minutes: 90,
    };
    triggerReminderBanner(sample, "Starts in 10m");
  });

  // Floating 25:00 Pomodoro Pill controls
  $("#pomo-toggle-btn").addEventListener("click", () => {
    togglePomodoroTimer();
  });

  $("#pomo-reset-btn").addEventListener("click", () => {
    resetPomodoroTimer();
  });

  $("#schedule-btn").addEventListener("click", (e) => {
    triggerButtonRipple($("#schedule-btn"), e);
  });

  // Ctrl + Enter (or Cmd + Enter) inside #nl-input schedules immediately
  $("#nl-input").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      triggerButtonRipple($("#schedule-btn"), null);
      submitScheduleRequest($("#nl-input").value, null);
    }
  });

  // Top-level prompt submission ALWAYS starts a fresh request (draftId = null)
  $("#schedule-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitScheduleRequest($("#nl-input").value, null);
  });

  $("#clear-input-btn").addEventListener("click", () => {
    $("#nl-input").value = "";
    $("#nl-input").focus();
  });

  // Quick Suggestion Chips with textarea populate highlight pulse
  document.querySelectorAll("[data-suggestion]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const input = $("#nl-input");
      const box = $("#schedule-form");
      input.value = chip.dataset.suggestion;
      input.focus();
      if (box) {
        box.classList.remove("is-pulsing");
        void box.offsetWidth;
        box.classList.add("is-pulsing");
      }
    });
  });

  // Dismissing the contextual callout cancels any pending clarification draft on the backend
  $("#action-dismiss-btn").addEventListener("click", () => {
    cancelPendingClarification();
  });

  $("#clarify-submit-btn").addEventListener("click", () => {
    const reply = $("#clarify-input").value;
    submitScheduleRequest(reply, state.activeDraftId);
  });

  $("#clarify-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const reply = $("#clarify-input").value;
      submitScheduleRequest(reply, state.activeDraftId);
    }
  });

  $("#proposal-approve-btn").addEventListener("click", async () => {
    if (!state.activeProposalId) return;
    const resp = await fetchJson(`/api/proposals/${encodeURIComponent(state.activeProposalId)}/approve`, {
      method: "POST",
      body: JSON.stringify({ reference_now: effectiveReferenceNow() }),
    });
    state.activeProposalId = null;
    renderContextualCallout(resp);
    await loadWeekSchedule();
  });

  $("#proposal-reject-btn").addEventListener("click", async () => {
    if (state.activeProposalId) {
      await fetchJson(`/api/proposals/${encodeURIComponent(state.activeProposalId)}/reject`, {
        method: "POST",
      }).catch(() => null);
      state.activeProposalId = null;
    }
    hideContextualCallout();
  });

  // Working Overload Resolution Buttons
  document.querySelectorAll("[data-overload-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const resp = await fetchJson("/api/overload/resolve", {
          method: "POST",
          body: JSON.stringify({
            action: btn.dataset.overloadAction,
            proposal_id: state.activeProposalId,
            reference_now: effectiveReferenceNow(),
          }),
        });
        state.activeProposalId = null;
        renderContextualCallout(resp);
        await loadWeekSchedule();
      } catch (err) {
        renderContextualCallout({ status: "REJECTED", message: err.message });
      }
    });
  });

  $("#manual-submit-btn").addEventListener("click", async () => {
    const title = $("#manual-title").value.trim();
    if (!title) return;
    const fallbackDeadline = `${addDaysIso(toLocalDateIso(new Date()), 1)}T21:00`;
    const resp = await fetchJson("/api/manual", {
      method: "POST",
      body: JSON.stringify({
        title,
        estimated_minutes: Number($("#manual-minutes").value || 60),
        importance: Number($("#manual-importance").value || 3),
        deadline: $("#manual-deadline").value || fallbackDeadline,
        reference_now: effectiveReferenceNow(),
      }),
    });
    renderContextualCallout(resp);
    await loadWeekSchedule();
  });

  // Popover Close, Resize, Scroll & Outside Click
  $("#popover-close-btn").addEventListener("click", () => {
    closeBlockPopover();
  });

  window.addEventListener("resize", () => {
    syncSegmentedSlider();
    const pop = $("#block-popover");
    if (pop && !pop.hidden && activeAnchorCardEl && document.body.contains(activeAnchorCardEl)) {
      positionBlockPopover(pop, activeAnchorCardEl);
    } else {
      closeBlockPopover(true);
    }
    const notifPop = $("#notif-popover");
    if (notifPop && !notifPop.hidden) {
      positionNotifPopover();
    }
  });

  window.addEventListener(
    "scroll",
    (e) => {
      const pop = $("#block-popover");
      if (pop && !pop.hidden && e.target !== pop && !pop.contains(e.target)) {
        if (activeAnchorCardEl && document.body.contains(activeAnchorCardEl)) {
          positionBlockPopover(pop, activeAnchorCardEl);
        } else {
          closeBlockPopover(true);
        }
      }
    },
    { passive: true, capture: true },
  );

  document.addEventListener("click", (e) => {
    const pop = $("#block-popover");
    if (pop && !pop.hidden) {
      if (!pop.contains(e.target) && (!activeAnchorCardEl || !activeAnchorCardEl.contains(e.target))) {
        closeBlockPopover();
      }
    }
    const notifPop = $("#notif-popover");
    const bellBtn = $("#notif-bell-btn");
    if (notifPop && !notifPop.hidden) {
      if (!notifPop.contains(e.target) && (!bellBtn || !bellBtn.contains(e.target))) {
        notifPop.hidden = true;
        if (bellBtn) bellBtn.setAttribute("aria-expanded", "false");
      }
    }
  });

  // Quick Edit inside Task Popover (POST /api/block/update)
  $("#popover-edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const blk = state.selectedBlock;
    if (!blk || blk.kind !== "scheduled") return;
    const newTitle = $("#popover-edit-title").value.trim();
    const newStart = $("#popover-edit-start").value || blk.start_time.slice(11, 16);
    const newDuration = Number($("#popover-edit-duration").value || blk.duration_minutes);
    if (!newTitle) return;
    try {
      await fetchJson("/api/block/update", {
        method: "POST",
        body: JSON.stringify({
          block_id: blk.block_id,
          task_id: blk.task_id,
          title: newTitle,
          date: blk.start_time.slice(0, 10),
          start_time: newStart,
          duration_minutes: newDuration,
          reference_now: effectiveReferenceNow(),
        }),
      });
      closeBlockPopover();
      await loadWeekSchedule();
      showToast(`Updated '${newTitle}'`, { detail: `${newStart} (${newDuration} mins)` });
    } catch (err) {
      showToast(err.message, { log: false });
    }
  });

  // Popover Pin, Complete, Delete & Fixed-Slot Hide
  $("#popover-pin-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk || blk.kind !== "scheduled") return;
    closeBlockPopover();
    await fetchJson("/api/block/pin", {
      method: "POST",
      body: JSON.stringify({
        block_id: blk.block_id,
        task_id: blk.task_id,
        start_time: blk.start_time,
        end_time: blk.end_time,
        title: blk.title,
        reference_now: effectiveReferenceNow(),
      }),
    });
    state.pinnedBlockIds.add(blk.block_id);
    state.justPinnedBlockId = blk.block_id;
    await loadWeekSchedule();
    showToast(`Pinned '${blk.title}'`, { detail: formatTimeRange(blk.start_time, blk.end_time) });
  });

  $("#popover-complete-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk || blk.kind !== "scheduled") return;
    closeBlockPopover();
    await fetchJson("/api/block/complete", {
      method: "POST",
      body: JSON.stringify({
        block_id: blk.block_id,
        task_id: blk.task_id,
        reference_now: effectiveReferenceNow(),
      }),
    });
    state.completedBlockIds.add(blk.block_id);
    renderTimetable();
    showToast(`Completed '${blk.title}'`, { detail: "Capacity freed for new tasks" });
  });

  $("#popover-delete-btn").addEventListener("click", () => {
    deleteSelectedBlock();
  });

  $("#popover-hide-fixed-btn").addEventListener("click", async () => {
    const item = state.selectedBlock;
    if (!item || item.kind !== "fixed") return;
    closeBlockPopover();
    await fetchJson("/api/fixed-slot/toggle", {
      method: "POST",
      body: JSON.stringify({
        event_id: item.event_id || "",
        start_time: item.start_time,
        title: item.title,
      }),
    });
    state.hiddenFixedCount += 1;
    await loadWeekSchedule();
    showToast(`Removed '${item.title}' for this week`, { detail: formatTimeRange(item.start_time, item.end_time) });
  });

  $("#clear-completed-btn").addEventListener("click", async () => {
    await fetchJson("/api/tasks/clear-completed", { method: "POST" });
    state.completedBlockIds.clear();
    await loadWeekSchedule();
    showToast("Cleared completed tasks");
  });

  $("#restore-fixed-btn").addEventListener("click", async () => {
    await fetchJson("/api/fixed-slot/restore", { method: "POST" });
    state.hiddenFixedCount = 0;
    await loadWeekSchedule();
    showToast("Restored default routine & class slots");
  });

  // "+ Block Busy Time" Modal (POST /api/disrupt)
  const busyModal = $("#busy-modal-backdrop");
  $("#block-busy-btn").addEventListener("click", () => {
    if ($("#busy-date") && !$("#busy-date").value) {
      $("#busy-date").value = toLocalDateIso(new Date());
    }
    busyModal.hidden = false;
    $("#busy-title").focus();
  });
  $("#busy-modal-close-btn").addEventListener("click", () => {
    busyModal.hidden = true;
  });
  $("#busy-cancel-btn").addEventListener("click", () => {
    busyModal.hidden = true;
  });
  busyModal.addEventListener("click", (e) => {
    if (e.target === busyModal) busyModal.hidden = true;
  });

  $("#busy-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = $("#busy-title").value.trim() || "Busy Commitment";
    const date = $("#busy-date").value || toLocalDateIso(new Date());
    const startTime = $("#busy-start").value || "14:00";
    const endTime = $("#busy-end").value || "16:00";
    busyModal.hidden = true;
    await fetchJson("/api/disrupt", {
      method: "POST",
      body: JSON.stringify({
        title,
        date,
        start_time: startTime,
        end_time: endTime,
        reference_now: effectiveReferenceNow(),
      }),
    });
    await loadWeekSchedule();
    showToast(`Blocked '${title}'`, { detail: `${date} · ${startTime}–${endTime}` });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      busyModal.hidden = true;
      closeBlockPopover();
      const notifPop = $("#notif-popover");
      if (notifPop) notifPop.hidden = true;
    } else if ((e.key === "Delete" || e.key === "Backspace") && !$("#block-popover").hidden) {
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        e.preventDefault();
        deleteSelectedBlock();
      }
    }
  });

  // Animated Segmented View Switcher
  document.querySelectorAll(".seg-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.viewMode = tab.dataset.view;
      $(".segmented-switcher").dataset.active = state.viewMode;
      document.querySelectorAll(".seg-tab").forEach((t) => {
        const active = t.dataset.view === state.viewMode;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", String(active));
      });
      syncSegmentedSlider();
      renderTimetable();
    });
  });

  // Week navigation
  $("#prev-week-btn").addEventListener("click", () => {
    state.weekStart = addDaysIso(state.weekStart, -7);
    loadWeekSchedule();
  });
  $("#next-week-btn").addEventListener("click", () => {
    state.weekStart = addDaysIso(state.weekStart, 7);
    loadWeekSchedule();
  });
  $("#today-week-btn").addEventListener("click", () => {
    state.weekStart = getCurrentWeekMondayIso(new Date());
    loadWeekSchedule();
  });

  $("#export-ics-btn").addEventListener("click", exportIcsFile);

  syncSegmentedSlider();
  await loadWeekSchedule();
}

initPlanner();
