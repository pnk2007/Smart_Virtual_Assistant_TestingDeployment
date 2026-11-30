/**
 * Academic Personal Productivity Assistant — V10 Workspace Controller
 *
 * Implements:
 *   - Part 1: Zero-emoji geometric design system, application rebranding, and conversational AI Chat Feed
 *   - Part 2: Task Pool drag-and-drop -> POST /api/block/create & "+ Add here" / empty slot Quick-Create Popover
 *   - Part 3: Google Calendar proportional 2D Time-Grid (06:00–23:00, 15m snap, overlap column splitting,
 *             direct pointer drag-move & bottom-edge resize), Whole Month 7-column matrix view,
 *             Sequential Task Grouping (linked chains + ripple shift), and Recurring Tasks
 *   - Part 4: Notion-Style Rich Notes Workspace (H1/H2/H3, Bold/Italic/Underline/Strike,
 *             UPPERCASE/lowercase/Title Case, Bullet/Numbered/To-Do Checkboxes/Quote/Divider, auto-save)
 *   - Part 5: Configurable approach alerts (5/10/15/30/0m lead time, Study + Fixed scope, Web Audio two-tone chime)
 *             and Interactive SVG Analytics Modal (Weekly Workload Bar Chart + Time Allocation Breakdown)
 */

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DAILY_LIMIT_HOURS = 6.0;
const GRID_START_HOUR = 0;
const GRID_END_HOUR = 24;
const DEFAULT_PX_PER_HOUR = 56; // 14px per 15-minute slot (24 * 56 = 1344px default height)
const MAX_HISTORY_STACK = 30;

const THEME_STORAGE_KEY = "appa_theme_v10";
const LANG_STORAGE_KEY = "appa_language_v11";
const FONT_SCALE_STORAGE_KEY = "appa_font_scale_v11";
const GRID_ZOOM_STORAGE_KEY = "appa_grid_zoom_v11";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "sidebarCollapsed";
const NOTIF_STORAGE_KEY = "appa_notifications_v10";
const NOTIF_SETTINGS_KEY = "appa_notif_settings_v10";
const POOL_STORAGE_KEY = "appa_task_pool_v10";
const NOTES_STORAGE_KEY = "appa_rich_notes_v10";
const CHAT_STORAGE_KEY = "appa_chat_feed_v10";
const SVG_NS = "http://www.w3.org/2000/svg";

const I18N_STRINGS = {
  en: {
    brandTitle: "Academic Personal Productivity Assistant",
    tabCalendar: "Calendar",
    tabNotes: "Notes",
    tabStats: "Stats",
    tabSettings: "Settings",
    blockBusyTime: "+ Block Busy Time",
    aiAssistantHeader: "AI SCHEDULING ASSISTANT",
    sendSchedule: "Send / Schedule",
    clearBtn: "Clear",
    addBtn: "+ Add",
    calendarFeedsHeader: "CALENDAR FEEDS & VIEW SETTINGS",
    feedFixedClasses: "Fixed University Classes",
    feedStudyPrep: "Study & Exam Prep",
    feedCodingLabs: "Coding Labs & Homework",
    feedPersonal: "Personal Commitments",
    scheduledStudy: "Scheduled Study",
    openFreeTime: "Open Free Time",
    busiestDay: "Busiest Day",
    openStatsAnalytics: "Full Stats & Goals",
    weeklyTimetable: "Weekly Timetable",
    viewWeek: "Week",
    viewMonth: "Month",
    viewAgenda: "Agenda",
    todayBtn: "Today",
    statsPageTitle: "Workload Statistics & Weekly Goals",
    statsPageSubtitle: "Live interactive charts, capacity metrics, and weekly study targets.",
    backToCalendar: "Back to Calendar",
    weeklyGoalsHeader: "WEEKLY GOALS & PROGRESS",
    editTargetBtn: "Edit Target",
    weeklyTargetHoursLabel: "Weekly Focus Target (hours):",
    saveBtn: "Save",
    cancelBtn: "Cancel",
    focusHoursLabel: "Focus Hours",
    completedTasksLabel: "Completed Tasks",
    weeklyEfficiencyLabel: "Weekly Efficiency",
    settingsPageTitle: "Workspace Preferences & Settings",
    settingsPageSubtitle: "Customize language consistency, font scaling, theme appearance, and Focus Mode notification defaults.",
    settingLangTitle: "Interface & AI Assistant Language",
    settingLangDesc: "Updates all UI labels and instructs the AI Scheduling Assistant to reply strictly in your chosen language.",
    settingFontTitle: "Font Size & UI Scale",
    settingFontDesc: "Adjusts the root --font-scale across calendar blocks, chat messages, and notes.",
    settingThemeTitle: "Workspace Theme",
    settingThemeDesc: "Switch between high-contrast Obsidian Dark Mode and warm Paper Light Mode.",
    settingZoomTitle: "24-Hour Timetable Vertical Zoom",
    settingZoomDesc: "You can also hold Ctrl + Scroll directly over the 24-hour calendar grid to zoom smoothly between 40px/hr and 96px/hr.",
    settingFocusTitle: "Notifications & Picture-in-Picture Focus Mode",
    settingFocusDesc: "Configure reminder lead time before sessions start and automatic Picture-in-Picture Focus HUD launch.",
    enableFocusMode: "Enable Focus Mode",
    disableFocusMode: "Disable Focus Mode",
    nlPlaceholder: "Ask the AI assistant to schedule tasks, split exam prep, or check free slots...",
  },
  vi: {
    brandTitle: "Academic Personal Productivity Assistant",
    tabCalendar: "Lịch biểu",
    tabNotes: "Ghi chú",
    tabStats: "Thống kê",
    tabSettings: "Cài đặt",
    blockBusyTime: "+ Chặn giờ bận",
    aiAssistantHeader: "TRỢ LÝ LẬP LỊCH AI",
    sendSchedule: "Gửi / Xếp lịch",
    clearBtn: "Xóa",
    addBtn: "+ Thêm",
    calendarFeedsHeader: "DANH MỤC LỊCH & HIỂN THỊ",
    feedFixedClasses: "Lịch học cố định trên trường",
    feedStudyPrep: "Ôn tập & Luyện thi",
    feedCodingLabs: "Thực hành Code & Bài tập",
    feedPersonal: "Công việc cá nhân",
    scheduledStudy: "Giờ tự học",
    openFreeTime: "Thời gian trống",
    busiestDay: "Ngày bận nhất",
    openStatsAnalytics: "Xem Thống kê & Mục tiêu",
    weeklyTimetable: "Thời khóa biểu tuần",
    viewWeek: "Tuần",
    viewMonth: "Tháng",
    viewAgenda: "Danh sách",
    todayBtn: "Hôm nay",
    statsPageTitle: "Thống kê khối lượng & Mục tiêu tuần",
    statsPageSubtitle: "Biểu đồ tương tác trực quan, chỉ số năng suất và mục tiêu giờ tự học hàng tuần.",
    backToCalendar: "Quay lại Lịch biểu",
    weeklyGoalsHeader: "MỤC TIÊU & TIẾN ĐỘ TUẦN",
    editTargetBtn: "Sửa mục tiêu",
    weeklyTargetHoursLabel: "Mục tiêu giờ tập trung (giờ/tuần):",
    saveBtn: "Lưu",
    cancelBtn: "Hủy",
    focusHoursLabel: "Giờ tập trung",
    completedTasksLabel: "Nhiệm vụ hoàn thành",
    weeklyEfficiencyLabel: "Hiệu suất tuần",
    settingsPageTitle: "Tùy chỉnh & Cài đặt không gian làm việc",
    settingsPageSubtitle: "Đồng bộ ngôn ngữ giao diện và trợ lý AI, cỡ chữ, giao diện Sáng/Tối và chế độ Tập trung PiP.",
    settingLangTitle: "Ngôn ngữ Giao diện & Trợ lý AI",
    settingLangDesc: "Cập nhật toàn bộ nhãn giao diện và yêu cầu Trợ lý AI phản hồi đúng ngôn ngữ đã chọn.",
    settingFontTitle: "Cỡ chữ & Tỷ lệ hiển thị",
    settingFontDesc: "Điều chỉnh tỷ lệ chữ (--font-scale) trên lịch, khung chat và ghi chú.",
    settingThemeTitle: "Giao diện Sáng / Tối",
    settingThemeDesc: "Chuyển đổi giữa giao diện Tối (Obsidian Dark) và Sáng (Paper Light).",
    settingZoomTitle: "Độ thu phóng dọc thời khóa biểu 24h",
    settingZoomDesc: "Giữ Ctrl + Cuộn chuột trực tiếp trên bảng lịch 24 giờ để thu phóng mượt từ 40px/giờ đến 96px/giờ.",
    settingFocusTitle: "Thông báo & Chế độ Tập trung (PiP Focus Mode)",
    settingFocusDesc: "Cấu hình thời gian nhắc trước buổi học và bảng đếm ngược nổi góc màn hình.",
    enableFocusMode: "Bật Chế độ Tập trung",
    disableFocusMode: "Tắt Chế độ Tập trung",
    nlPlaceholder: "Yêu cầu trợ lý AI xếp lịch học, chia nhỏ bài ôn thi hoặc kiểm tra giờ trống...",
  },
};

const DEFAULT_TASK_POOL = [
  { id: "POOL_01", title: "Review OOP Lecture slides", minutes: 30, importance: 3, urgent: false },
  { id: "POOL_02", title: "Read Chapter 4 of DSA Textbook", minutes: 45, importance: 3, urgent: false },
  { id: "POOL_03", title: "Buy weekly groceries", minutes: 30, importance: 3, urgent: false },
  { id: "POOL_04", title: "Exercise / Workout", minutes: 60, importance: 5, urgent: true },
];

const DEFAULT_NOTE_PAGES = [
  {
    id: "NOTE_01",
    title: "Data Structures & Algorithms — Midterm Review",
    updatedAt: Date.now() - 180000,
    blocks: [
      { id: "NB_1", type: "h1", text: "Trees, Heaps & Graph Traversals", bold: false, italic: false, underline: false, strike: false },
      { id: "NB_2", type: "quote", text: "Focus on time complexity proofs and amortized analysis before Friday's lab.", bold: false, italic: true, underline: false, strike: false },
      { id: "NB_3", type: "todo", text: "Implement AVL tree rotations and balance factor checks", checked: true, bold: false, italic: false, underline: false, strike: false },
      { id: "NB_4", type: "todo", text: "Practice Dijkstra and Bellman-Ford shortest path problems (90m)", checked: false, bold: false, italic: false, underline: false, strike: false },
      { id: "NB_5", type: "h2", text: "Key Complexity Summary", bold: false, italic: false, underline: false, strike: false },
      { id: "NB_6", type: "bullet", text: "Binary Heap insert / extract-min: O(log V)", bold: false, italic: false, underline: false, strike: false },
      { id: "NB_7", type: "bullet", text: "Breadth-First Search & Depth-First Search: O(V + E)", bold: false, italic: false, underline: false, strike: false },
    ],
  },
  {
    id: "NOTE_02",
    title: "Calculus II & Linear Algebra Weekly Problem Set",
    updatedAt: Date.now() - 3600000,
    blocks: [
      { id: "NB_21", type: "h1", text: "Eigenvalues, Orthogonality & Series Convergence", bold: false, italic: false, underline: false, strike: false },
      { id: "NB_22", type: "number", text: "Complete Gram-Schmidt orthogonalization exercises 4.1 - 4.8", bold: false, italic: false, underline: false, strike: false },
      { id: "NB_23", type: "number", text: "Verify Taylor series remainder bounds for midterm practice", bold: false, italic: false, underline: false, strike: false },
    ],
  },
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
  const jsDay = dt.getDay();
  const diffToMonday = jsDay === 0 ? -6 : 1 - jsDay;
  const monday = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + diffToMonday);
  return toLocalDateIso(monday);
}

const nowInit = new Date();

const state = {
  workspaceMode: "calendar", // "calendar" | "notes" | "stats" | "settings"
  sidebarCollapsed: false,
  referenceNow: null,
  weekStart: getCurrentWeekMondayIso(nowInit),
  monthYear: { year: nowInit.getFullYear(), month: nowInit.getMonth() + 1 },
  viewMode: "grid", // "grid" (Week) | "month" (Month) | "agenda" (Agenda)
  theme: "dark",
  language: "en",
  fontScale: 1,
  pxPerHour: DEFAULT_PX_PER_HOUR,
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
  monthData: null,
  expandedMonthDates: new Set(),
  desktopAlertsEnabled: false,
  notifSettings: {
    leadMinutes: 10,
    scope: "both", // "both" | "study" | "fixed"
    soundEnabled: true,
  },
  notifications: [],
  chatMessages: [],
  taskPool: [],
  notes: [],
  activeNoteId: null,
  activeNoteBlockId: null,
  noteSearchQuery: "",
  feedVisibility: {
    fixed: true,
    study: true,
    coding: true,
    personal: true,
  },
  focusMode: {
    active: false,
    running: false,
    totalSeconds: 25 * 60,
    remainingSeconds: 25 * 60,
    timerId: null,
    blockId: null,
    taskTitle: null,
    slotLabel: null,
    catDotClass: "dot-blue",
    catLabel: "FOCUS MODE ACTIVE",
  },
  metricValues: {
    scheduledHours: 0,
    openFreeHours: 42.0,
    busiestDayHours: 0,
  },
  undoStack: [],
  redoStack: [],
  copiedTask: null, // For Context Menu Copy & Paste
  hasAutoScrolledGrid: false,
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
    else if (k === "checked" && typeof v === "boolean") node.checked = v;
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function createCheckSvg(className = "complete-check-svg") {
  return svgEl(
    "svg",
    { viewBox: "0 0 16 16", class: className, "aria-hidden": "true" },
    svgEl("path", { d: "M3.2 8.4L6.6 11.8L12.8 4.6" }),
  );
}

function createGripSvg() {
  return svgEl(
    "svg",
    { viewBox: "0 0 16 16", class: "mono-icon", "aria-hidden": "true" },
    svgEl("path", { d: "M3 5h10M3 8h10M3 11h10" }),
  );
}

function createRepeatSvg() {
  return svgEl(
    "svg",
    { viewBox: "0 0 16 16", class: "mono-icon", style: "width:11px;height:11px;", "aria-hidden": "true" },
    svgEl("path", { d: "M11 2l3 3-3 3M2 8V6a1 1 0 0 1 1-1h11M5 14l-3-3 3-3M14 8v2a1 1 0 0 1-1 1H2" }),
  );
}

function createChainSvg() {
  return svgEl(
    "svg",
    { viewBox: "0 0 16 16", class: "mono-icon", style: "width:11px;height:11px;", "aria-hidden": "true" },
    svgEl("path", { d: "M6.5 9.5l3-3M5.5 11.5l-1.3 1.3a2 2 0 0 1-2.8-2.8l1.3-1.3M10.5 4.5l1.3-1.3a2 2 0 0 1 2.8 2.8l-1.3 1.3" }),
  );
}

function clearNode(node) {
  if (!node) return node;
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

function formatRecurrenceRuleLabel(rule) {
  if (!rule) return "";
  if (typeof rule === "object") {
    return String(rule.frequency || "daily").toUpperCase();
  }
  const s = String(rule).trim();
  return s === "NONE" ? "" : s.toUpperCase();
}

function classifyBlockCategory(title, kind = "scheduled", slotCategory = "", entryType = "") {
  const low = (title || "").toLowerCase();
  if (entryType === "personal_commitment") {
    return { key: "personal", cardClass: "cat-personal", dotClass: "dot-personal", label: "Personal" };
  }
  if (kind === "fixed") {
    if (slotCategory === "lab" || /\b(thực hành|lab|oop|dsa)\b/.test(low)) {
      return { key: "coding", cardClass: "cat-coding", dotClass: "dot-coding", label: "Coding Lab" };
    }
    return { key: "fixed", cardClass: "cat-fixed", dotClass: "dot-fixed", label: "Fixed Class" };
  }
  if (/\b(c\+\+|python|java|oop|dsa|ctdl|lab|code|coding|homework|assignment|debug|docker|fastapi|sql|git|thực hành|lập trình|bài tập)\b/.test(low)) {
    return { key: "coding", cardClass: "cat-coding", dotClass: "dot-coding", label: "Coding Lab" };
  }
  if (
    /\b(study|exam|midterm|final|quiz|calculus|algebra|physics|chemistry|biology|math|lecture|review|read|reading|chapter|textbook|slide|slides|notes|essay|report|thesis|research|problem set|revision|ôn|ôn thi|ôn tập|giữa kỳ|cuối kỳ|giải tích|đại số|vật lý|mạng máy tính|giáo trình|đọc|chương|báo cáo|tiểu luận|tiếng anh|ielts|toeic)\b/.test(
      low,
    )
  ) {
    return { key: "study", cardClass: "cat-study", dotClass: "dot-study", label: "Study Prep" };
  }
  // Custom / unrecognized tasks default to Personal Commitments (Emerald Green) rather than Study & Exam Prep
  return { key: "personal", cardClass: "cat-personal", dotClass: "dot-personal", label: "Personal" };
}

function addDaysIso(dateStr, offsetDays) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + offsetDays);
  return toLocalDateIso(dt);
}

function effectiveReferenceNow() {
  return state.referenceNow || toLocalDateTimeIso(new Date());
}

function isoToMinutesFromMidnight(isoStr) {
  const hh = Number(isoStr.slice(11, 13));
  const mm = Number(isoStr.slice(14, 16));
  return hh * 60 + mm;
}

function minutesToHHMM(totalMinutes) {
  const clamped = Math.max(0, Math.min(23 * 60 + 45, Math.round(totalMinutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${pad2(hh)}:${pad2(mm)}`;
}

function hhmmToMinutes(hhmmStr) {
  if (!hhmmStr || typeof hhmmStr !== "string") return 9 * 60;
  const parts = hhmmStr.trim().split(":");
  const hh = Number(parts[0]) || 0;
  const mm = Number(parts[1]) || 0;
  return hh * 60 + mm;
}

function snapMinutes15(mins) {
  return Math.round(mins / 15) * 15;
}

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

function syncSegmentedSlider() {
  const switcher = $(".segmented-switcher");
  if (!switcher) return;
  const activeTab = switcher.querySelector(`.seg-tab[data-view="${state.viewMode}"]`);
  if (!activeTab || activeTab.offsetWidth === 0) return;
  switcher.dataset.measured = "true";
  switcher.style.setProperty("--slider-x", `${activeTab.offsetLeft - 2}px`);
  switcher.style.setProperty("--slider-w", `${activeTab.offsetWidth}px`);
}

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
  clockEl.textContent = `${dayName}, ${monthName} ${dayNum} · ${hh}:${mm}`;
}

function applyTheme(theme, animate = false) {
  const nextTheme = theme === "light" ? "light" : "dark";
  state.theme = nextTheme;

  const commitDomTheme = () => {
    document.documentElement.dataset.theme = nextTheme;
    const labelEl = $("#theme-toggle-label");
    if (labelEl) {
      labelEl.textContent = nextTheme === "dark" ? "Light" : "Dark";
    }
    if ($("#settings-theme-select")) {
      $("#settings-theme-select").value = nextTheme;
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

function applyLanguage(lang, showConfirmation = false) {
  const nextLang = lang === "vi" ? "vi" : "en";
  state.language = nextLang;
  document.documentElement.lang = nextLang;
  const dict = I18N_STRINGS[nextLang] || I18N_STRINGS.en;

  document.querySelectorAll("[data-i18n]").forEach((node) => {
    const key = node.dataset.i18n;
    if (key && dict[key]) {
      node.textContent = dict[key];
    }
  });

  if ($("#nl-input") && dict.nlPlaceholder) {
    $("#nl-input").placeholder = dict.nlPlaceholder;
  }
  if ($("#settings-language-select")) {
    $("#settings-language-select").value = nextLang;
  }

  try {
    localStorage.setItem(LANG_STORAGE_KEY, nextLang);
  } catch (_) {
    // ignore
  }

  if (showConfirmation) {
    showToast(
      nextLang === "vi"
        ? "Đã chuyển sang Tiếng Việt (Giao diện & Trợ lý AI)"
        : "Language set to English (UI & AI Assistant)",
      { log: false },
    );
  }
}

function applyFontScale(scaleVal, showConfirmation = false) {
  const numeric = Number(scaleVal) || 1;
  const clamped = Math.max(0.85, Math.min(1.35, numeric));
  state.fontScale = clamped;
  document.documentElement.style.setProperty("--font-scale", String(clamped));
  if ($("#settings-font-scale-select")) {
    $("#settings-font-scale-select").value = String(clamped);
  }
  try {
    localStorage.setItem(FONT_SCALE_STORAGE_KEY, String(clamped));
  } catch (_) {
    // ignore
  }
  if (showConfirmation) {
    showToast(`UI font scale set to ${Math.round(clamped * 100)}%`, { log: false });
  }
}

function applyGridZoom(pxVal, showConfirmation = false) {
  const numeric = Number(pxVal) || DEFAULT_PX_PER_HOUR;
  const clamped = moveClamp(Math.round(numeric), 40, 96);
  state.pxPerHour = clamped;
  document.documentElement.style.setProperty("--hour-height", `${clamped}px`);
  const zoomPct = Math.round((clamped / DEFAULT_PX_PER_HOUR) * 100);
  if ($("#cal-zoom-readout")) {
    $("#cal-zoom-readout").textContent = `${zoomPct}%`;
  }
  if ($("#settings-grid-zoom-select")) {
    const options = Array.from($("#settings-grid-zoom-select").options);
    const closest = options.reduce((prev, curr) =>
      Math.abs(Number(curr.value) - clamped) < Math.abs(Number(prev.value) - clamped) ? curr : prev,
    );
    $("#settings-grid-zoom-select").value = closest.value;
  }
  try {
    localStorage.setItem(GRID_ZOOM_STORAGE_KEY, String(clamped));
  } catch (_) {
    // ignore
  }
  if (state.weekData && state.viewMode === "grid") {
    renderWeekTimeGrid(buildDayItems(state.weekData));
  }
  if (showConfirmation) {
    showToast(`Timetable vertical zoom set to ${clamped}px/hr (${zoomPct}%)`, { log: false });
  }
}

function applySidebarCollapsed(collapsed, persist = true) {
  const isCollapsed = Boolean(collapsed);
  state.sidebarCollapsed = isCollapsed;

  const sidebarEl = $("#left-command-sidebar") || $(".command-sidebar");
  const workspaceEl = $("#calendar-workspace-view");
  const toggleBtn = $("#sidebar-toggle-btn");

  if (sidebarEl) {
    sidebarEl.classList.toggle("sidebar-collapsed", isCollapsed);
    sidebarEl.setAttribute("aria-hidden", String(isCollapsed));
  }
  if (workspaceEl) {
    workspaceEl.classList.toggle("is-sidebar-collapsed", isCollapsed);
  }
  if (toggleBtn) {
    toggleBtn.classList.toggle("is-collapsed", isCollapsed);
    toggleBtn.setAttribute("aria-expanded", String(!isCollapsed));
    const tooltip = isCollapsed ? "Expand Sidebar (Ctrl+\\)" : "Toggle Sidebar (Ctrl+\\)";
    toggleBtn.title = tooltip;
    toggleBtn.setAttribute("aria-label", tooltip);
  }

  if (persist) {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, isCollapsed ? "true" : "false");
    } catch (_) {
      // ignore storage errors
    }
  }

  // Trigger layout and KPI chart recalculation after the 260ms transition completes
  setTimeout(() => {
    window.dispatchEvent(new Event("resize"));
    if (state.viewMode === "month" && state.monthData) {
      updateOverviewAndGoals(buildMonthDayItems(state.monthData));
    } else if (state.weekData) {
      updateOverviewAndGoals(buildDayItems(state.weekData));
    }
  }, 270);
}

function toggleLeftSidebar() {
  if (state.workspaceMode !== "calendar") {
    switchWorkspaceMode("calendar");
    if (state.sidebarCollapsed) {
      applySidebarCollapsed(false, true);
    }
    return;
  }
  applySidebarCollapsed(!state.sidebarCollapsed, true);
}

function initPreferences() {
  let savedLang = "en";
  let savedScale = "1";
  let savedZoom = String(DEFAULT_PX_PER_HOUR);
  let savedSidebarCollapsed = "false";
  try {
    savedLang = localStorage.getItem(LANG_STORAGE_KEY) || "en";
    savedScale = localStorage.getItem(FONT_SCALE_STORAGE_KEY) || "1";
    savedZoom = localStorage.getItem(GRID_ZOOM_STORAGE_KEY) || String(DEFAULT_PX_PER_HOUR);
    savedSidebarCollapsed = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) || "false";
  } catch (_) {
    // ignore
  }
  applyLanguage(savedLang, false);
  applyFontScale(Number(savedScale) || 1, false);
  applyGridZoom(Number(savedZoom) || DEFAULT_PX_PER_HOUR, false);
  applySidebarCollapsed(savedSidebarCollapsed === "true", false);
}

// =====================================================================
// GLOBAL UNDO / REDO HISTORY STACK (MAX 30 SNAPSHOTS)
// =====================================================================

function cloneNotesSnapshot(notesList) {
  return (notesList || []).map((p) => ({
    ...p,
    blocks: (p.blocks || []).map((b) => ({ ...b })),
  }));
}

function captureScheduleSnapshot(label = "Change") {
  const blocks = ((state.weekData && state.weekData.blocks) || []).map((b) => ({
    block_id: b.block_id,
    task_id: b.task_id,
    title: b.title,
    start_time: b.start_time,
    end_time: b.end_time,
    duration_minutes: b.duration_minutes,
    entry_type: b.entry_type || "academic_task",
    locked: Boolean(b.locked),
    is_Fallback: Boolean(b.is_Fallback),
    group_id: b.group_id || null,
    group_order: b.group_order || null,
    recurrence_rule: b.recurrence_rule || null,
    series_id: b.series_id || null,
  }));
  const busySlots = ((state.weekData && state.weekData.busy_slots) || []).map((s) => ({
    event_id: s.event_id,
    title: s.title,
    start_time: s.start_time,
    end_time: s.end_time,
    category: s.category || "busy",
  }));
  return {
    kind: state.workspaceMode === "notes" ? "notes" : "schedule",
    label,
    blocks,
    busy_slots: busySlots,
    pinned_block_ids: Array.from(state.pinnedBlockIds),
    completed_block_ids: Array.from(state.completedBlockIds),
    task_pool: state.taskPool.map((t) => ({ ...t })),
    hidden_fixed_count: state.hiddenFixedCount,
    notes: cloneNotesSnapshot(state.notes),
    active_note_id: state.activeNoteId,
  };
}

function syncUndoRedoButtons() {
  const undoBtn = $("#undo-btn");
  const redoBtn = $("#redo-btn");
  if (undoBtn) {
    undoBtn.disabled = state.undoStack.length === 0;
    const topUndo = state.undoStack[state.undoStack.length - 1];
    undoBtn.title = topUndo ? `Undo ${topUndo.label} (Ctrl+Z)` : "Undo (Ctrl+Z)";
  }
  if (redoBtn) {
    redoBtn.disabled = state.redoStack.length === 0;
    const topRedo = state.redoStack[state.redoStack.length - 1];
    redoBtn.title = topRedo ? `Redo ${topRedo.label} (Ctrl+Y)` : "Redo (Ctrl+Y / Ctrl+Shift+Z)";
  }
}

function pushUndoSnapshot(label = "Schedule change", kind = "schedule") {
  if (kind === "schedule" && !state.weekData) return;
  const snap = captureScheduleSnapshot(label);
  snap.kind = kind;
  state.undoStack.push(snap);
  if (state.undoStack.length > MAX_HISTORY_STACK) {
    state.undoStack.shift();
  }
  state.redoStack = [];
  syncUndoRedoButtons();
}

let lastNoteTextSnapAt = 0;
function pushNotesUndoSnapshot(label = "Edit note", throttleMs = 0) {
  const now = Date.now();
  if (throttleMs > 0 && now - lastNoteTextSnapAt < throttleMs) {
    return;
  }
  lastNoteTextSnapAt = now;
  pushUndoSnapshot(label, "notes");
}

async function applyHistorySnapshot(snap) {
  if (snap.notes && Array.isArray(snap.notes)) {
    state.notes = cloneNotesSnapshot(snap.notes);
    state.activeNoteId = snap.active_note_id || (state.notes[0] && state.notes[0].id) || null;
    saveNotes();
    if (state.workspaceMode === "notes") {
      renderNotesWorkspace();
    }
  }
  if (snap.kind !== "notes") {
    await fetchJson("/api/schedule/restore", {
      method: "POST",
      body: JSON.stringify({
        blocks: snap.blocks,
        busy_slots: snap.busy_slots,
        pinned_block_ids: snap.pinned_block_ids,
        completed_block_ids: snap.completed_block_ids,
        reference_now: effectiveReferenceNow(),
      }),
    });
    state.pinnedBlockIds = new Set(snap.pinned_block_ids || []);
    state.completedBlockIds = new Set(snap.completed_block_ids || []);
    state.taskPool = (snap.task_pool || []).map((t) => ({ ...t }));
    state.hiddenFixedCount = Number(snap.hidden_fixed_count || 0);
    saveTaskPool();
    renderTaskPool();
    await loadActiveScheduleView();
  }
}

async function performUndo() {
  if (!state.undoStack.length) return;
  const targetSnap = state.undoStack.pop();
  const currentSnap = captureScheduleSnapshot(targetSnap.label);
  state.redoStack.push(currentSnap);
  if (state.redoStack.length > MAX_HISTORY_STACK) {
    state.redoStack.shift();
  }
  syncUndoRedoButtons();
  try {
    await applyHistorySnapshot(targetSnap);
    showToast(`Undid: ${targetSnap.label}`, { log: false });
  } catch (err) {
    showToast(err.message, { log: false });
  }
}

async function performRedo() {
  if (!state.redoStack.length) return;
  const targetSnap = state.redoStack.pop();
  const currentSnap = captureScheduleSnapshot(targetSnap.label);
  state.undoStack.push(currentSnap);
  if (state.undoStack.length > MAX_HISTORY_STACK) {
    state.undoStack.shift();
  }
  syncUndoRedoButtons();
  try {
    await applyHistorySnapshot(targetSnap);
    showToast(`Redid: ${targetSnap.label}`, { log: false });
  } catch (err) {
    showToast(err.message, { log: false });
  }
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
// PART 1.4: LINEAR / NOTION-AI CONVERSATIONAL CHAT FEED
// =====================================================================

function loadChatFeed() {
  try {
    const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        state.chatMessages = parsed;
        return;
      }
    }
  } catch (_) {
    // ignore
  }
  state.chatMessages = [
    {
      id: "MSG_INIT",
      role: "assistant",
      tone: "ok",
      label: "AI Assistant",
      text: "Ready to plan your week. Ask me to schedule study blocks, split exam prep, or check your free capacity.",
    },
  ];
}

function saveChatFeed() {
  try {
    sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(state.chatMessages.slice(-20)));
  } catch (_) {
    // ignore
  }
}

function renderChatFeed(isThinking = false) {
  const feedEl = $("#ai-chat-feed");
  if (!feedEl) return;
  clearNode(feedEl);

  for (const msg of state.chatMessages.slice(-10)) {
    if (msg.role === "user") {
      feedEl.append(
        el("div", { class: "chat-msg chat-msg-user" }, msg.text),
      );
    } else {
      feedEl.append(
        el(
          "div",
          {
            class: "chat-msg chat-msg-assistant",
            dataset: { tone: msg.tone || "ok" },
          },
          el("div", { class: "chat-msg-meta" }, el("span", {}, msg.label || "Assistant")),
          el("div", {}, msg.text),
        ),
      );
    }
  }

  if (isThinking) {
    feedEl.append(
      el(
        "div",
        { class: "chat-thinking-row" },
        el("span", { class: "status-dot dot-blue" }),
        el("span", {}, "Analyzing timetable constraints..."),
      ),
    );
  }
  feedEl.scrollTop = feedEl.scrollHeight;
}

function appendChatMessage(role, text, options = {}) {
  state.chatMessages.push({
    id: `MSG_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    role,
    text,
    tone: options.tone || "ok",
    label: options.label || (role === "user" ? "You" : "Assistant"),
  });
  saveChatFeed();
  renderChatFeed(false);
}

// =====================================================================
// PART 2.1: TASK POOL / INBOX DRAG-AND-DROP -> POST /api/block/create
// =====================================================================

function loadTaskPool() {
  try {
    const raw = sessionStorage.getItem(POOL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.taskPool = parsed;
        return;
      }
    }
  } catch (_) {
    // ignore
  }
  state.taskPool = DEFAULT_TASK_POOL.map((item) => ({ ...item }));
}

function saveTaskPool() {
  try {
    sessionStorage.setItem(POOL_STORAGE_KEY, JSON.stringify(state.taskPool));
  } catch (_) {
    // ignore
  }
}

async function schedulePoolTaskDirect(poolItem, targetDateIso, snappedStartHHMM = "auto") {
  pushUndoSnapshot(`Schedule '${poolItem.title}'`);
  try {
    const resp = await fetchJson("/api/block/create", {
      method: "POST",
      body: JSON.stringify({
        title: poolItem.title,
        date: targetDateIso,
        start_time: snappedStartHHMM,
        duration_minutes: Number(poolItem.minutes || 45),
        importance: poolItem.importance || (poolItem.urgent ? 5 : 3),
        auto_slot: snappedStartHHMM === "auto",
        reference_now: effectiveReferenceNow(),
      }),
    });
    if (resp.status === "OK") {
      state.taskPool = state.taskPool.filter((t) => t.id !== poolItem.id);
      saveTaskPool();
      renderTaskPool();
      await loadActiveScheduleView();
      const blocks = (resp.schedule_result && resp.schedule_result.scheduled_blocks) || [];
      const created = blocks[0];
      const timeLabel = created ? formatTimeRange(created.start_time, created.end_time) : snappedStartHHMM;
      showToast(`Scheduled '${poolItem.title}'`, {
        detail: `${targetDateIso} · ${timeLabel} (${poolItem.minutes}m)`,
      });
    } else {
      renderContextualCallout(resp);
      await loadActiveScheduleView();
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
    counterEl.textContent = `TASK POOL / INBOX (${state.taskPool.length})`;
  }

  for (const item of state.taskPool) {
    const catInfo = classifyBlockCategory(item.title, "scheduled");
    const badges = [el("span", { class: "pool-dur-badge" }, `${item.minutes}m`)];
    if (item.urgent) {
      badges.push(el("span", { class: "pool-urgent-badge" }, "Urgent"));
    }

    const card = el(
      "div",
      {
        class: `pool-task-card ${catInfo.cardClass}`,
        draggable: "true",
        title: `Category: ${catInfo.label} · Drag onto any day column or time slot on the calendar, or click to schedule today`,
        onclick: () => {
          const todayIso = toLocalDateIso(new Date());
          schedulePoolTaskDirect(item, todayIso, "auto");
        },
      },
      el(
        "div",
        { class: "pool-card-left" },
        el("span", { class: "pool-grip", "aria-hidden": "true" }, createGripSvg()),
        el("span", { class: `status-dot ${catInfo.dotClass}`, "aria-hidden": "true" }),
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
      document.querySelectorAll(".is-drop-target").forEach((col) => {
        col.classList.remove("is-drop-target");
      });
    });

    listEl.append(card);
  }
}

// =====================================================================
// UNIFIED RIGHT-CLICK CONTEXT MENU CONTROLLER
// =====================================================================

let activeContextMenuTarget = null;

function closeContextMenu() {
  const menu = $("#calendar-context-menu");
  if (menu) {
    menu.hidden = true;
    menu.querySelectorAll(".ctx-item").forEach((it) => it.classList.remove("is-selected"));
  }
  activeContextMenuTarget = null;
}

function getSubsequentSameDayBlocks(currentItem) {
  if (!currentItem || !currentItem.start_time) return [];
  const dayKey = currentItem.start_time.slice(0, 10);
  const currentStart = currentItem.start_time;
  const allBlocks = (state.weekData && state.weekData.blocks) || [];
  return allBlocks
    .filter((b) => {
      if (b.block_id === currentItem.block_id) return false;
      if (b.start_time.slice(0, 10) !== dayKey) return false;
      return b.start_time.localeCompare(currentStart) > 0;
    })
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
}

function openContextMenu({ clientX, clientY, type, payload }) {
  closeBlockPopover(true);
  closeQuickCreatePopover();
  const notifPop = $("#notif-popover");
  if (notifPop) notifPop.hidden = true;

  const menu = $("#calendar-context-menu");
  if (!menu) return;
  if (menu.parentElement !== document.body) {
    document.body.appendChild(menu);
  }

  activeContextMenuTarget = { type, payload };

  const emptyGroup = $("#ctx-empty-group");
  const schedGroup = $("#ctx-scheduled-group");
  const fixedGroup = $("#ctx-fixed-group");

  emptyGroup.hidden = type !== "empty";
  schedGroup.hidden = type !== "scheduled";
  fixedGroup.hidden = type !== "fixed";

  if (type === "empty") {
    const pasteBtn = $("#ctx-paste-btn");
    const pasteLbl = $("#ctx-paste-label");
    if (state.copiedTask) {
      pasteBtn.hidden = false;
      pasteLbl.textContent = `Paste '${state.copiedTask.title.slice(0, 18)}'`;
    } else {
      pasteBtn.hidden = true;
    }
  } else if (type === "scheduled") {
    const isCompleted = state.completedBlockIds.has(payload.block_id);
    const isPinned = state.pinnedBlockIds.has(payload.block_id);
    const isFocused = state.focusMode.active && state.focusMode.blockId === payload.block_id;
    const compLbl = $("#ctx-complete-label");
    const pinLbl = $("#ctx-pin-label");
    const focusLbl = $("#ctx-focus-label");
    const chainBtn = $("#ctx-chain-btn");
    const chainLbl = $("#ctx-chain-label");
    if (compLbl) compLbl.textContent = isCompleted ? "Reopen task" : "Mark completed";
    if (pinLbl) pinLbl.textContent = isPinned ? "Unpin time slot" : "Pin time slot";
    if (focusLbl) {
      const dict = I18N_STRINGS[state.language] || I18N_STRINGS.en;
      focusLbl.textContent = isFocused ? dict.disableFocusMode : dict.enableFocusMode;
    }

    const subsequentSameDay = getSubsequentSameDayBlocks(payload);
    if (payload.group_id) {
      if (chainLbl) chainLbl.textContent = "Unlink sequence chain";
      if (chainBtn) {
        chainBtn.disabled = false;
        chainBtn.classList.remove("is-disabled");
        chainBtn.title = "Unlink this task from its sequential chain";
      }
    } else if (subsequentSameDay.length === 0) {
      if (chainLbl) chainLbl.textContent = "Link to next task (Last task today)";
      if (chainBtn) {
        chainBtn.disabled = true;
        chainBtn.classList.add("is-disabled");
        chainBtn.title = "End-of-day task: no subsequent tasks scheduled later today to link forward.";
      }
    } else {
      if (chainLbl) chainLbl.textContent = "Link to next task";
      if (chainBtn) {
        chainBtn.disabled = false;
        chainBtn.classList.remove("is-disabled");
        chainBtn.title = `Link forward to ${subsequentSameDay[0].title}`;
      }
    }
  }

  menu.style.visibility = "hidden";
  menu.style.display = "flex";
  menu.hidden = false;

  const rect = menu.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = clientX;
  let top = clientY;

  // Horizontal clamping & auto-flip
  if (left + rect.width > vw - 12) {
    left = Math.max(12, clientX - rect.width);
  }
  // Vertical clamping & auto-flip
  if (top + rect.height > vh - 12) {
    top = Math.max(12, clientY - rect.height);
  }

  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  menu.style.display = "";
  menu.style.visibility = "visible";
}

async function handleContextMenuAction(action) {
  const target = activeContextMenuTarget
    ? {
        type: activeContextMenuTarget.type,
        payload: activeContextMenuTarget.payload ? { ...activeContextMenuTarget.payload } : null,
      }
    : null;
  closeContextMenu();
  if (!target || !target.payload) return;

  const { type, payload } = target;

  if (type === "empty") {
    const { dateIso, startHHMM, clientX, clientY } = payload;
    if (action === "create-event") {
      openQuickCreatePopover({ dateIso, startHHMM, clientX, clientY });
    } else if (action === "block-busy") {
      pushUndoSnapshot("Block 1h busy time");
      const startMin = hhmmToMinutes(startHHMM);
      const endMin = Math.min(24 * 60, startMin + 60);
      try {
        await fetchJson("/api/busy", {
          method: "POST",
          body: JSON.stringify({
            title: "Busy Time",
            label: "Busy Time",
            date: dateIso,
            day: dateIso,
            start_time: startHHMM,
            end_time: minutesToHHMM(endMin),
            duration_minutes: 60,
            reference_now: effectiveReferenceNow(),
          }),
        });
        await loadActiveScheduleView();
        showToast("Blocked 1-hour busy time and adjusted schedule", {
          detail: `${dateIso} · ${startHHMM} – ${minutesToHHMM(endMin)}`,
        });
      } catch (err) {
        showToast(err.message, { log: false });
      }
    } else if (action === "paste-task") {
      if (!state.copiedTask) return;
      const t = state.copiedTask;
      pushUndoSnapshot(`Paste '${t.title}'`);
      try {
        const resp = await fetchJson("/api/block/create", {
          method: "POST",
          body: JSON.stringify({
            title: t.title,
            date: dateIso,
            start_time: startHHMM,
            duration_minutes: t.duration_minutes || 60,
            importance: (t.task && t.task.importance) || 3,
            allow_overlap: true,
            auto_slot: false,
            reference_now: effectiveReferenceNow(),
          }),
        });
        await loadActiveScheduleView();
        showToast(resp.message || `Pasted '${t.title}' at ${startHHMM}`);
      } catch (err) {
        showToast(err.message, { log: false });
      }
    }
  } else if (type === "scheduled") {
    const blk = payload;
    if (action === "edit-block") {
      openBlockPopover(blk, document.querySelector(`[data-block-id="${CSS.escape(blk.block_id)}"]`));
    } else if (action === "toggle-complete") {
      pushUndoSnapshot(`Complete '${blk.title}'`);
      try {
        const res = await fetchJson("/api/block/complete", {
          method: "POST",
          body: JSON.stringify({
            block_id: blk.block_id,
            task_id: blk.task_id,
            reference_now: effectiveReferenceNow(),
          }),
        });
        if (res.completed) {
          state.completedBlockIds.add(blk.block_id);
        } else {
          state.completedBlockIds.delete(blk.block_id);
        }
        await loadActiveScheduleView();
        showToast(res.message || (res.completed ? `Completed '${blk.title}'` : `Reopened '${blk.title}'`));
      } catch (err) {
        showToast(err.message, { log: false });
      }
    } else if (action === "toggle-pin") {
      pushUndoSnapshot(`Pin '${blk.title}'`);
      try {
        const res = await fetchJson("/api/block/pin", {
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
        if (res.pinned) {
          state.pinnedBlockIds.add(blk.block_id);
        } else {
          state.pinnedBlockIds.delete(blk.block_id);
        }
        await loadActiveScheduleView();
        showToast(res.message || (res.pinned ? `Pinned '${blk.title}'` : `Unpinned '${blk.title}'`));
      } catch (err) {
        showToast(err.message, { log: false });
      }
    } else if (action === "start-focus") {
      if (state.focusMode.active && state.focusMode.blockId === blk.block_id) {
        disableFocusMode();
      } else {
        enableFocusMode(blk);
      }
    } else if (action === "toggle-chain") {
      if (blk.group_id) {
        pushUndoSnapshot(`Unlink '${blk.title}'`);
        try {
          await fetchJson("/api/block/group", {
            method: "POST",
            body: JSON.stringify({
              action: "unlink",
              block_ids: [blk.block_id],
              reference_now: effectiveReferenceNow(),
            }),
          });
          await loadActiveScheduleView();
          showToast(`Unlinked '${blk.title}' from sequential chain`);
        } catch (err) {
          showToast(err.message, { log: false });
        }
      } else {
        const subsequentSameDay = getSubsequentSameDayBlocks(blk);
        if (subsequentSameDay.length === 0) {
          showToast("End-of-day task: no subsequent task later today to link forward.", { log: false });
          return;
        }
        openBlockPopover(blk, document.querySelector(`[data-block-id="${CSS.escape(blk.block_id)}"]`));
        const linkSel = $("#popover-link-target");
        if (linkSel) linkSel.focus();
      }
    } else if (action === "duplicate-task") {
      state.copiedTask = { ...blk };
      showToast(`Copied '${blk.title}'`, {
        detail: "Right-click any empty slot or date cell and choose 'Paste task'",
      });
    } else if (action === "delete-task") {
      const deletedCopy = { ...blk };
      pushUndoSnapshot(`Delete '${deletedCopy.title}'`);
      try {
        await fetchJson("/api/block/delete", {
          method: "POST",
          body: JSON.stringify({
            block_id: blk.block_id,
            task_id: blk.task_id,
            delete_mode: "single",
            reference_now: effectiveReferenceNow(),
          }),
        });
        state.pinnedBlockIds.delete(blk.block_id);
        state.completedBlockIds.delete(blk.block_id);
        await loadActiveScheduleView();

        showToast(`Deleted '${deletedCopy.title}' — Undo`, {
          detail: formatTimeRange(deletedCopy.start_time, deletedCopy.end_time),
          duration: 5000,
          action: {
            label: "Undo",
            onClick: () => {
              performUndo();
            },
          },
        });
      } catch (err) {
        showToast(err.message, { log: false });
      }
    }
  } else if (type === "fixed") {
    const slot = payload;
    if (action === "view-fixed") {
      openBlockPopover(slot, document.querySelector(`[data-event-id="${CSS.escape(slot.event_id || "")}"]`));
    } else if (action === "study-after-fixed") {
      const fixedEndIso = slot.end_time;
      const targetDate = fixedEndIso.slice(0, 10);
      const targetStart = fixedEndIso.slice(11, 16);
      openQuickCreatePopover({ dateIso: targetDate, startHHMM: targetStart });
    } else if (action === "skip-fixed") {
      pushUndoSnapshot(`Skip '${slot.title}'`);
      try {
        await fetchJson("/api/fixed-slot/toggle", {
          method: "POST",
          body: JSON.stringify({
            event_id: slot.event_id || "",
            start_time: slot.start_time,
            title: slot.title,
          }),
        });
        state.hiddenFixedCount += 1;
        await loadActiveScheduleView();
        showToast(`Removed '${slot.title}' for this week`);
      } catch (err) {
        showToast(err.message, { log: false });
      }
    }
  }
}

// =====================================================================
// PART 2.2: QUICK-CREATE POPOVER (FOR 2D GRID & MONTH RIGHT-CLICK QUICK-CREATE)
// =====================================================================

let activeQuickCreateAnchor = null;
let quickCreateOpenedAt = 0;

function openQuickCreatePopover({ dateIso, startHHMM = "09:00", anchorEl = null, clientX = null, clientY = null }) {
  closeBlockPopover(true);
  const notifPop = $("#notif-popover");
  if (notifPop) notifPop.hidden = true;

  const pop = $("#quick-create-popover");
  if (!pop) return;
  if (pop.parentElement !== document.body) {
    document.body.appendChild(pop);
  }

  quickCreateOpenedAt = Date.now();
  activeQuickCreateAnchor = anchorEl;
  $("#qc-slot-label").textContent = `${dateIso} · ${startHHMM}`;
  $("#qc-title").value = "";
  $("#qc-date").value = dateIso;
  $("#qc-start").value = startHHMM;
  $("#qc-duration").value = "60";
  if ($("#qc-category")) $("#qc-category").value = "study";
  $("#qc-importance").value = "3";
  $("#qc-recurrence").value = "NONE";
  if ($("#qc-recurrence-count")) $("#qc-recurrence-count").value = "4";

  pop.style.zIndex = "9999";
  pop.style.visibility = "hidden";
  pop.style.display = "block";
  pop.hidden = false;

  const popRect = pop.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let top = 120;
  let left = Math.round((vw - popRect.width) / 2);

  if (clientX !== null && clientY !== null) {
    top = clientY + 10;
    if (top + popRect.height > vh - 16) {
      top = Math.max(16, clientY - popRect.height - 10);
    }
    left = Math.max(16, Math.min(clientX - Math.round(popRect.width / 2), vw - popRect.width - 16));
  } else if (anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    top = r.bottom + 8;
    if (top + popRect.height > vh - 16) {
      top = Math.max(16, r.top - popRect.height - 8);
    }
    left = Math.max(16, Math.min(r.left, vw - popRect.width - 16));
  }

  pop.style.top = `${Math.round(top)}px`;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.display = "";
  pop.style.visibility = "visible";
  setTimeout(() => {
    if ($("#qc-title")) $("#qc-title").focus();
  }, 15);
}

function closeQuickCreatePopover() {
  const pop = $("#quick-create-popover");
  if (pop) pop.hidden = true;
  activeQuickCreateAnchor = null;
}

// =====================================================================
// PART 5.1: CONFIGURABLE NOTIFICATIONS & WEB AUDIO TWO-TONE CHIME
// =====================================================================

function loadNotifSettings() {
  try {
    const raw = localStorage.getItem(NOTIF_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        state.notifSettings = {
          leadMinutes: Number(parsed.leadMinutes ?? 10),
          scope: parsed.scope || "both",
          soundEnabled: parsed.soundEnabled !== false,
        };
      }
    }
  } catch (_) {
    // ignore
  }
  if ($("#notif-lead-select")) $("#notif-lead-select").value = String(state.notifSettings.leadMinutes);
  if ($("#settings-lead-time-select")) $("#settings-lead-time-select").value = String(state.notifSettings.leadMinutes);
  if ($("#notif-scope-select")) $("#notif-scope-select").value = state.notifSettings.scope;
  if ($("#notif-sound-checkbox")) $("#notif-sound-checkbox").checked = state.notifSettings.soundEnabled;
}

function saveNotifSettings() {
  try {
    localStorage.setItem(NOTIF_SETTINGS_KEY, JSON.stringify(state.notifSettings));
  } catch (_) {
    // ignore
  }
}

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
    // ignore
  }
  state.notifications = [
    {
      id: "N_INIT_1",
      title: "Academic Workspace Ready · 0 conflicts",
      detail: "Timetable synchronized with real-time clock",
      timestamp: Date.now() - 45000,
      read: false,
    },
  ];
}

function saveStoredNotifications() {
  try {
    sessionStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(state.notifications.slice(0, 40)));
  } catch (_) {
    // ignore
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
    listEl.append(
      el("p", { class: "notif-empty" }, "No notifications yet. Schedule or update tasks to see activity logs here."),
    );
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

function playReminderChime(force = false) {
  if (!force && !state.notifSettings.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    // Pleasant two-tone harmonic chime (D5 -> A5)
    const now = ctx.currentTime;
    const tone1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    tone1.type = "sine";
    tone1.frequency.setValueAtTime(587.33, now);
    gain1.gain.setValueAtTime(0.09, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    tone1.connect(gain1);
    gain1.connect(ctx.destination);
    tone1.start(now);
    tone1.stop(now + 0.25);

    const tone2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    tone2.type = "sine";
    tone2.frequency.setValueAtTime(880.0, now + 0.16);
    gain2.gain.setValueAtTime(0.0001, now);
    gain2.gain.setValueAtTime(0.1, now + 0.16);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    tone2.connect(gain2);
    gain2.connect(ctx.destination);
    tone2.start(now + 0.16);
    tone2.stop(now + 0.56);
  } catch (_) {
    // ignore audio policy block
  }
}

function triggerReminderBanner(block, leadLabel = "Starts in 10 mins", forceSound = false) {
  const stack = $("#reminder-banner-stack");
  if (!stack) return;

  const cleanTitle = normalizeSinglePartTitle(block.title);
  const timeRange = formatTimeRange(block.start_time, block.end_time);
  const blockId = block.block_id || block.id || "reminder";
  const lead = Number(state.notifSettings.leadMinutes ?? 10);
  const dedupTag = `task-reminder-${blockId}-${lead}`;

  if (!forceSound && notifiedEvents.has(dedupTag)) {
    return;
  }
  notifiedEvents.add(dedupTag);

  logNotification(`${leadLabel}: ${cleanTitle}`, `${timeRange} (${block.duration_minutes || 60} mins)`);
  playReminderChime(forceSound);

  if (
    state.desktopAlertsEnabled &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      new Notification("Academic Personal Productivity Assistant", {
        body: `${cleanTitle} (${timeRange}) — ${leadLabel}`,
        icon: "/static/favicon.svg",
        badge: "/static/favicon.svg",
        tag: dedupTag,
        renotify: false,
      });
    } catch (_) {
      // ignore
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
        enableFocusMode(block);
        card.remove();
      },
    },
    "Enable Focus Mode",
  );

  card.append(
    el(
      "div",
      { class: "reminder-banner-top" },
      el(
        "span",
        { class: "reminder-kicker" },
        el("span", { class: "status-dot dot-blue", style: "margin-right:6px;" }),
        leadLabel,
      ),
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
  if (!state.weekData) return;
  const now = new Date();
  const todayIso = toLocalDateIso(now);
  const nowMs = now.getTime();
  const lead = Number(state.notifSettings.leadMinutes ?? 10);
  const scope = state.notifSettings.scope || "both";

  const candidateEvents = [];
  if (scope === "both" || scope === "study") {
    for (const blk of state.weekData.blocks || []) {
      if (state.completedBlockIds.has(blk.block_id)) continue;
      candidateEvents.push({
        id: blk.block_id,
        title: blk.title,
        start_time: blk.start_time,
        end_time: blk.end_time,
        duration_minutes: blk.duration_minutes,
      });
    }
  }
  if (scope === "both" || scope === "fixed") {
    for (const slot of state.weekData.fixed_slots || []) {
      if (slot.category === "sleep") continue;
      candidateEvents.push({
        id: `${slot.event_id}_${slot.start_time}`,
        title: slot.title,
        start_time: slot.start_time,
        end_time: slot.end_time,
        duration_minutes: Math.max(15, Math.round((new Date(slot.end_time) - new Date(slot.start_time)) / 60000)),
      });
    }
  }

  for (const ev of candidateEvents) {
    if (ev.start_time.slice(0, 10) !== todayIso) continue;
    const startMs = new Date(ev.start_time).getTime();
    const diffMins = (startMs - nowMs) / 60000;
    const eventKey = `${ev.id}_lead_${lead}`;
    if (Math.abs(diffMins - lead) <= 0.9 && !notifiedEvents.has(eventKey)) {
      notifiedEvents.add(eventKey);
      const label = lead === 0 ? "Starting now" : `Starts in ${lead} mins`;
      triggerReminderBanner(ev, label, false);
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

// ---------------- Persistent Picture-in-Picture (PiP) Focus Mode HUD ----------------
function renderPipFocusHud() {
  const hud = $("#pip-focus-hud");
  if (!hud) return;

  if (!state.focusMode.active) {
    hud.hidden = true;
    document.body.classList.remove("has-pip-focus");
    return;
  }

  hud.hidden = false;
  document.body.classList.add("has-pip-focus");

  const dotEl = $("#pip-cat-dot");
  const catLabelEl = $("#pip-cat-label");
  const statusTagEl = $("#pip-status-tag");
  const titleEl = $("#pip-task-title");
  const slotEl = $("#pip-task-slot");
  const timeEl = $("#pip-countdown-display");
  const fillEl = $("#pip-progress-fill");
  const pauseLabelEl = $("#pip-pause-label");

  if (dotEl) dotEl.className = `status-dot ${state.focusMode.catDotClass || "dot-blue"}`;
  if (catLabelEl) catLabelEl.textContent = state.focusMode.catLabel || "FOCUS MODE ACTIVE";
  if (statusTagEl) {
    statusTagEl.textContent = state.focusMode.running ? "LIVE" : "PAUSED";
    statusTagEl.classList.toggle("is-paused", !state.focusMode.running);
  }
  if (titleEl) titleEl.textContent = state.focusMode.taskTitle || "Study Session";
  if (slotEl) slotEl.textContent = state.focusMode.slotLabel || "Active Focus Session";

  const rem = Math.max(0, state.focusMode.remainingSeconds);
  const hrs = Math.floor(rem / 3600);
  const mins = Math.floor((rem % 3600) / 60);
  const secs = rem % 60;
  if (timeEl) {
    timeEl.textContent = hrs > 0 ? `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}` : `${pad2(mins)}:${pad2(secs)}`;
  }

  const total = Math.max(1, state.focusMode.totalSeconds || 1500);
  const pct = Math.max(0, Math.min(100, Math.round((rem / total) * 100)));
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (pauseLabelEl) pauseLabelEl.textContent = state.focusMode.running ? "Pause" : "Resume";
}

function startFocusModeInterval() {
  if (state.focusMode.timerId) {
    clearInterval(state.focusMode.timerId);
    state.focusMode.timerId = null;
  }
  state.focusMode.running = true;
  renderPipFocusHud();
  state.focusMode.timerId = setInterval(() => {
    if (state.focusMode.remainingSeconds > 0) {
      state.focusMode.remainingSeconds -= 1;
      renderPipFocusHud();
    } else {
      clearInterval(state.focusMode.timerId);
      state.focusMode.timerId = null;
      state.focusMode.running = false;
      renderPipFocusHud();
      playReminderChime(true);
      showToast(`Focus Mode completed: '${state.focusMode.taskTitle || "Session"}'`);
    }
  }, 1000);
}

function enableFocusMode(blockOrTitle) {
  let title = "Study Session";
  let blockId = null;
  let durMins = 25;
  let slotLabel = "25m Focus Session";
  let catDotClass = "dot-blue";
  let catLabel = "FOCUS MODE · STUDY PREP";

  if (blockOrTitle && typeof blockOrTitle === "object") {
    title = normalizeSinglePartTitle(blockOrTitle.title || "Study Session");
    blockId = blockOrTitle.block_id || blockOrTitle.id || null;
    durMins = Number(blockOrTitle.duration_minutes || 25);
    if (blockOrTitle.start_time && blockOrTitle.end_time) {
      slotLabel = `${formatTimeRange(blockOrTitle.start_time, blockOrTitle.end_time)} (${durMins}m)`;
    } else {
      slotLabel = `${durMins}m Focus Session`;
    }
    const catInfo = blockOrTitle.catInfo || classifyBlockCategory(title, blockOrTitle.kind || "scheduled");
    catDotClass = catInfo.dotClass || "dot-blue";
    catLabel = `FOCUS MODE · ${(catInfo.label || "STUDY").toUpperCase()}`;
  } else if (typeof blockOrTitle === "string" && blockOrTitle.trim()) {
    title = normalizeSinglePartTitle(blockOrTitle.trim());
    const catInfo = classifyBlockCategory(title, "scheduled");
    catDotClass = catInfo.dotClass || "dot-blue";
    catLabel = `FOCUS MODE · ${(catInfo.label || "STUDY").toUpperCase()}`;
  }

  const totalSecs = Math.max(60, Math.min(4 * 3600, durMins * 60));
  state.focusMode.active = true;
  state.focusMode.blockId = blockId;
  state.focusMode.taskTitle = title;
  state.focusMode.slotLabel = slotLabel;
  state.focusMode.catDotClass = catDotClass;
  state.focusMode.catLabel = catLabel;
  state.focusMode.totalSeconds = totalSecs;
  state.focusMode.remainingSeconds = totalSecs;

  startFocusModeInterval();
  showToast(`Focus Mode enabled for '${title}'`, {
    detail: "Picture-in-Picture HUD pinned to bottom-right across all tabs",
  });
}

function togglePauseFocusMode() {
  if (!state.focusMode.active) return;
  if (state.focusMode.running) {
    if (state.focusMode.timerId) {
      clearInterval(state.focusMode.timerId);
      state.focusMode.timerId = null;
    }
    state.focusMode.running = false;
    renderPipFocusHud();
  } else {
    startFocusModeInterval();
  }
}

function disableFocusMode() {
  if (state.focusMode.timerId) {
    clearInterval(state.focusMode.timerId);
    state.focusMode.timerId = null;
  }
  const prevTitle = state.focusMode.taskTitle;
  state.focusMode.active = false;
  state.focusMode.running = false;
  state.focusMode.blockId = null;
  renderPipFocusHud();
  if (prevTitle) {
    showToast(`Disabled Focus Mode for '${prevTitle}'`, { log: false });
  }
}

function startPomodoroFocus(taskTitle) {
  enableFocusMode(taskTitle);
}

function startPomodoroForTask(taskTitle) {
  enableFocusMode(taskTitle);
}

// ---------------- Stacked Spring Toasts ----------------
function showToast(message, options = {}) {
  const { detail = "", log = true, action = null, duration = 2850 } = options;
  if (log) {
    logNotification(message, detail);
  }
  const stack = $("#toast-stack");
  if (!stack) return;

  const children = [
    createCheckSvg("toast-icon-svg"),
    el("span", {}, message),
  ];

  if (action && action.label && typeof action.onClick === "function") {
    const actionBtn = el(
      "button",
      {
        type: "button",
        class: "notif-link-btn",
        style: "color: #529CCA; font-weight: 700; margin-left: 6px; cursor: pointer; text-decoration: underline;",
        onclick: (e) => {
          e.stopPropagation();
          action.onClick();
          toast.remove();
        },
      },
      action.label,
    );
    children.push(actionBtn);
  }

  const progressBar = el("span", {
    class: "toast-progress-bar",
    "aria-hidden": "true",
    style: `animation-duration: ${duration}ms;`,
  });
  children.push(progressBar);

  const toast = el(
    "div",
    { class: "notion-toast" },
    ...children,
  );
  stack.append(toast);

  setTimeout(() => {
    toast.classList.add("is-exiting");
    setTimeout(() => toast.remove(), 170);
  }, duration);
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

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// v11 (ADR-008): "where did it go?" - list each new block with its day, and move the calendar to the
// week of the first one (a task booked next Thursday used to be invisible in the current week).
function describeBlocks(blocks) {
  return [...blocks]
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .map((b) => {
      const d = new Date(b.start_time);
      const day = `${WEEKDAY_SHORT[d.getDay()]} ${b.start_time.slice(8, 10)}/${b.start_time.slice(5, 7)}`;
      return `${day} · ${formatTimeRange(b.start_time, b.end_time)}`;
    })
    .join("; ");
}

function focusWeekOfBlocks(blocks) {
  if (!blocks.length) return;
  const first = [...blocks].map((b) => b.start_time).sort()[0];
  const monday = getCurrentWeekMondayIso(new Date(first));
  if (monday && monday !== state.weekStart) {
    state.weekStart = monday;
  }
}

function renderContextualCallout(resp) {
  const status = resp.status;
  if (status === "OK") {
    hideContextualCallout();
    const blocks = (resp.schedule_result && resp.schedule_result.scheduled_blocks) || [];
    const baseText = resp.message || (blocks.length ? `Scheduled ${blocks.length} session(s) with 0 conflicts.` : "Schedule updated.");
    const summaryText = blocks.length ? `${baseText} → ${describeBlocks(blocks)}` : baseText;
    focusWeekOfBlocks(blocks);
    appendChatMessage("assistant", summaryText, { tone: "ok", label: "Scheduled" });
    showToast(resp.committed ? "Schedule updated" : summaryText, {
      detail: blocks.length ? `Scheduled ${blocks.length} block(s)` : "",
    });
    return;
  }

  if (status === "QUERY_RESULT") {
    hideContextualCallout();
    appendChatMessage("assistant", resp.message || "Schedule overview ready.", {
      tone: "ok",
      label: "Schedule Summary",
    });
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
    appendChatMessage("assistant", resp.message || "Please provide missing task details.", {
      tone: "warn",
      label: "Clarification Needed",
    });
  } else if (status === "PENDING_APPROVAL") {
    badge.className = "priority-tag tag-low";
    badge.textContent = "Suggested Split";
    title.textContent = "Review Study Sessions";
    $("#panel-approval").hidden = false;
    appendChatMessage("assistant", resp.message || "Proposed study session split is ready for approval.", {
      tone: "ok",
      label: "Review Split",
    });
  } else if (status === "OVERLOAD") {
    badge.className = "priority-tag tag-medium";
    badge.textContent = "Busy Schedule";
    title.textContent = "Not enough free hours before deadline";
    $("#panel-overload").hidden = false;
    appendChatMessage("assistant", resp.message || "Schedule capacity exceeded before deadline.", {
      tone: "warn",
      label: "Overload Warning",
    });
  } else if (status === "FALLBACK") {
    badge.className = "priority-tag tag-medium";
    badge.textContent = "Manual Entry";
    title.textContent = "Add task details directly";
    $("#panel-manual").hidden = false;
    appendChatMessage("assistant", resp.message || "Use the manual entry form below.", {
      tone: "warn",
      label: "Manual Fallback",
    });
  } else if (status === "REJECTED") {
    badge.className = "priority-tag tag-high";
    badge.textContent = "Rejected";
    title.textContent = "Could not schedule request";
    appendChatMessage("assistant", resp.message || "Request rejected by safety or domain validation.", {
      tone: "error",
      label: "Rejected",
    });
  }
}

// ---------------- Smooth Number Roll-Up & Weekly Goals Sync ----------------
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

function highlightCalendarDayByKey(dateKey, active) {
  if (!dateKey) return;
  document.querySelectorAll(`[data-date-key="${CSS.escape(dateKey)}"]`).forEach((elNode) => {
    elNode.classList.toggle("is-kpi-highlighted", active);
  });
}

function generateSparklineSvgPath(values, width = 240, height = 44, paddingX = 6, paddingY = 5) {
  if (!values || values.length === 0) {
    const baselineY = height - paddingY;
    return {
      line: `M${paddingX} ${baselineY} L${width - paddingX} ${baselineY}`,
      area: `M${paddingX} ${baselineY} L${width - paddingX} ${baselineY} L${width - paddingX} ${height} L${paddingX} ${height} Z`,
      points: [],
    };
  }
  const minVal = 0;
  const maxVal = Math.max(...values, 1.0);
  const n = values.length;
  const innerW = width - paddingX * 2;
  const innerH = height - paddingY * 2;

  const points = values.map((v, i) => {
    const x = paddingX + (n > 1 ? (i / (n - 1)) * innerW : innerW / 2);
    const norm = (v - minVal) / (maxVal - minVal);
    const y = height - paddingY - norm * innerH;
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  });

  // Smooth cubic bezier / Catmull-Rom curve for area & line charts
  let lineD = "";
  if (points.length === 1) {
    lineD = `M${paddingX} ${points[0][1]} L${width - paddingX} ${points[0][1]}`;
  } else {
    lineD = `M${points[0][0]} ${points[0][1]}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const midX = Math.round(((p0[0] + p1[0]) / 2) * 10) / 10;
      lineD += ` C${midX} ${p0[1]}, ${midX} ${p1[1]}, ${p1[0]} ${p1[1]}`;
    }
  }
  const areaD = `${lineD} L${points[points.length - 1][0]} ${height} L${points[0][0]} ${height} Z`;
  return { line: lineD, area: areaD, points };
}

function renderInteractiveAreaKpiChart(svgNode, subBadgeEl, defaultSubText, days, values, colorHex, formatTooltip) {
  if (!svgNode) return;
  const width = 240;
  const height = 44;
  const { line, area, points } = generateSparklineSvgPath(values, width, height);
  const lineEl = svgNode.querySelector(".spark-line");
  const areaEl = svgNode.querySelector(".spark-area");
  if (lineEl) lineEl.setAttribute("d", line);
  if (areaEl) areaEl.setAttribute("d", area);

  let hoverLayer = svgNode.querySelector(".spark-hover-layer");
  if (!hoverLayer) {
    hoverLayer = svgEl("g", { class: "spark-hover-layer" });
    svgNode.appendChild(hoverLayer);
  }
  clearNode(hoverLayer);

  if (subBadgeEl && !subBadgeEl.classList.contains("is-scrubbing")) {
    subBadgeEl.textContent = defaultSubText;
  }

  const n = days.length;
  if (!n || !points.length) return;
  const colW = width / n;

  days.forEach((day, idx) => {
    const pt = points[idx] || [colW * idx + colW / 2, height - 6];
    const guideLine = svgEl("line", {
      x1: String(pt[0]),
      y1: "2",
      x2: String(pt[0]),
      y2: String(height),
      stroke: colorHex,
      "stroke-width": "1",
      "stroke-dasharray": "2 2",
      opacity: "0",
    });
    const dot = svgEl("circle", {
      class: "spark-scrub-dot",
      cx: String(pt[0]),
      cy: String(pt[1]),
      r: n > 14 ? "2.4" : "3.4",
      fill: colorHex,
      stroke: "var(--bg-sidebar)",
      "stroke-width": "1.5",
      opacity: n <= 7 ? "0.85" : "0",
    });
    const hitRect = svgEl("rect", {
      class: "spark-hit-col",
      x: String(Math.round(idx * colW * 10) / 10),
      y: "0",
      width: String(Math.ceil(colW)),
      height: String(height),
    });

    hitRect.addEventListener("mouseenter", () => {
      dot.setAttribute("opacity", "1");
      dot.setAttribute("r", "4.5");
      guideLine.setAttribute("opacity", "0.55");
      if (subBadgeEl) {
        subBadgeEl.textContent = formatTooltip(day, values[idx]);
        subBadgeEl.classList.add("is-scrubbing");
      }
      highlightCalendarDayByKey(day.dateKey, true);
    });

    hitRect.addEventListener("mouseleave", () => {
      dot.setAttribute("opacity", n <= 7 ? "0.85" : "0");
      dot.setAttribute("r", n > 14 ? "2.4" : "3.4");
      guideLine.setAttribute("opacity", "0");
      if (subBadgeEl) {
        subBadgeEl.textContent = defaultSubText;
        subBadgeEl.classList.remove("is-scrubbing");
      }
      highlightCalendarDayByKey(day.dateKey, false);
    });

    hitRect.addEventListener("click", (e) => {
      e.stopPropagation();
      const targetEl = document.querySelector(`[data-date-key="${CSS.escape(day.dateKey)}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      }
    });

    hoverLayer.append(guideLine, dot, hitRect);
  });
}

function renderInteractiveBarKpiChart(svgNode, subBadgeEl, defaultSubText, days, values, busiestIdx) {
  if (!svgNode) return;
  const width = 240;
  const height = 44;
  let barsLayer = svgNode.querySelector(".spark-bars-layer");
  if (!barsLayer) {
    barsLayer = svgEl("g", { class: "spark-bars-layer" });
    svgNode.appendChild(barsLayer);
  }
  clearNode(barsLayer);

  if (subBadgeEl && !subBadgeEl.classList.contains("is-scrubbing")) {
    subBadgeEl.textContent = defaultSubText;
  }

  const n = days.length;
  if (!n) return;
  const maxVal = Math.max(...values, 1.0);
  const gap = n <= 7 ? 6 : 1.5;
  const totalGap = gap * (n - 1);
  const barW = Math.max(2.5, (width - 12 - totalGap) / n);

  days.forEach((day, idx) => {
    const val = values[idx] || 0;
    const norm = val / maxVal;
    const barH = Math.max(4, Math.round(norm * (height - 10)));
    const x = 6 + idx * (barW + gap);
    const y = height - barH - 2;
    const isBusiest = idx === busiestIdx && val > 0;

    const barRect = svgEl("rect", {
      class: `spark-bar-rect ${isBusiest ? "is-busiest" : "is-muted"}`,
      x: String(Math.round(x * 10) / 10),
      y: String(y),
      width: String(Math.round(barW * 10) / 10),
      height: String(barH),
    });

    const hitRect = svgEl("rect", {
      class: "spark-hit-col",
      x: String(Math.round((x - gap / 2) * 10) / 10),
      y: "0",
      width: String(Math.round((barW + gap) * 10) / 10),
      height: String(height),
    });

    const onEnter = () => {
      barRect.classList.add("is-hovered");
      if (subBadgeEl) {
        const labelDay = days.length > 7 ? `${day.dayName} ${day.dateKey.slice(8, 10)}` : day.dayName;
        subBadgeEl.textContent = `${labelDay}: ${val.toFixed(1)} hrs total load`;
        subBadgeEl.classList.add("is-scrubbing");
      }
      highlightCalendarDayByKey(day.dateKey, true);
    };

    const onLeave = () => {
      barRect.classList.remove("is-hovered");
      if (subBadgeEl) {
        subBadgeEl.textContent = defaultSubText;
        subBadgeEl.classList.remove("is-scrubbing");
      }
      highlightCalendarDayByKey(day.dateKey, false);
    };

    hitRect.addEventListener("mouseenter", onEnter);
    hitRect.addEventListener("mouseleave", onLeave);
    hitRect.addEventListener("click", (e) => {
      e.stopPropagation();
      const targetEl = document.querySelector(`[data-date-key="${CSS.escape(day.dateKey)}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      }
    });

    barsLayer.append(barRect, hitRect);
  });
}

function updateOverviewAndGoals(days) {
  let totalScheduledMins = 0;
  let busiestDayName = null;
  let busiestDayMins = 0;
  let busiestDayIdx = -1;
  let hasCompletedBlocks = false;
  let totalScheduledCount = 0;
  let completedCount = 0;
  let earliestUpcoming = null;

  const nowIso = toLocalDateTimeIso(new Date());

  const studyHoursPerDay = [];
  const freeHoursPerDay = [];
  const busiestWorkloadPerDay = [];

  days.forEach((day, idx) => {
    let dayStudyMins = 0;
    let dayFixedMins = 0;
    for (const item of day.items) {
      if (item.kind === "scheduled") {
        totalScheduledCount += 1;
        if (state.completedBlockIds.has(item.block_id)) {
          hasCompletedBlocks = true;
          completedCount += 1;
        } else {
          totalScheduledMins += item.duration_minutes;
          dayStudyMins += item.duration_minutes;
          if (item.end_time >= nowIso) {
            if (!earliestUpcoming || item.start_time.localeCompare(earliestUpcoming.start_time) < 0) {
              earliestUpcoming = item;
            }
          }
        }
      } else {
        dayFixedMins += item.duration_minutes;
      }
    }
    const dayTotalMins = dayStudyMins + dayFixedMins;
    if (dayTotalMins > busiestDayMins) {
      busiestDayMins = dayTotalMins;
      busiestDayName = days.length > 7 ? `${day.dayName} ${day.dateKey.slice(5)}` : day.dayName;
      busiestDayIdx = idx;
    }
    const dayStudyHrs = dayStudyMins / 60;
    const dayFreeHrs = Math.max(0, DAILY_LIMIT_HOURS - dayStudyHrs);
    studyHoursPerDay.push(dayStudyHrs);
    freeHoursPerDay.push(dayFreeHrs);
    busiestWorkloadPerDay.push(dayTotalMins / 60);
  });

  state.upNextBlock = earliestUpcoming;

  const scheduledHours = totalScheduledMins / 60;
  const maxPeriodHours = days.length * DAILY_LIMIT_HOURS;
  const openFreeHours = Math.max(0, maxPeriodHours - scheduledHours);
  const busiestHours = busiestDayMins / 60;

  animateHoursCounter($("#metric-scheduled-study"), state.metricValues.scheduledHours, scheduledHours, 450);
  animateHoursCounter($("#metric-open-free"), state.metricValues.openFreeHours, openFreeHours, 450);

  if ($("#cal-mini-scheduled")) $("#cal-mini-scheduled").textContent = `${scheduledHours.toFixed(1)} hrs`;
  if ($("#cal-mini-free")) $("#cal-mini-free").textContent = `${openFreeHours.toFixed(1)} hrs`;

  const busiestNode = $("#metric-busiest-day");
  if (!busiestDayName || busiestHours === 0) {
    if (busiestNode) busiestNode.textContent = "None yet";
    if ($("#cal-mini-busiest")) $("#cal-mini-busiest").textContent = "None yet";
  } else {
    if ($("#cal-mini-busiest")) {
      $("#cal-mini-busiest").textContent = `${busiestDayName} (${busiestHours.toFixed(1)}h)`;
    }
    animateHoursCounter(
      busiestNode,
      state.metricValues.busiestDayHours,
      busiestHours,
      450,
      (v) => `${busiestDayName} (${v.toFixed(1)} hrs)`,
    );
  }

  const periodLabel = days.length > 7 ? "Planned this month" : "Planned this week";

  // 1. Scheduled Study Full-Width Interactive Sapphire Blue Area Chart
  renderInteractiveAreaKpiChart(
    $("#spark-scheduled"),
    $("#metric-scheduled-sub"),
    periodLabel,
    days,
    studyHoursPerDay,
    "#529CCA",
    (d, val) => {
      const labelDay = days.length > 7 ? `${d.dayName} ${d.dateKey.slice(8, 10)}` : d.dayName;
      return `${labelDay}: ${val.toFixed(1)} hrs scheduled`;
    },
  );

  // 2. Open Free Time Full-Width Interactive Emerald Green Area Chart
  renderInteractiveAreaKpiChart(
    $("#spark-free"),
    $("#metric-free-sub"),
    "Available before daily limit",
    days,
    freeHoursPerDay,
    "#34D399",
    (d, val) => {
      const labelDay = days.length > 7 ? `${d.dayName} ${d.dateKey.slice(8, 10)}` : d.dayName;
      return `${labelDay}: ${val.toFixed(1)} hrs free`;
    },
  );

  // 3. Busiest Day Full-Width Interactive Amber-Orange Smooth Area-Line Chart (unified with Scheduled & Free)
  renderInteractiveAreaKpiChart(
    $("#spark-busiest"),
    $("#metric-busiest-sub"),
    "Heaviest daily workload",
    days,
    busiestWorkloadPerDay,
    "#F59E0B",
    (d, val) => {
      const labelDay = days.length > 7 ? `${d.dayName} ${d.dateKey.slice(8, 10)}` : d.dayName;
      return `${labelDay}: ${val.toFixed(1)} hrs total load`;
    },
  );

  state.metricValues.scheduledHours = scheduledHours;
  state.metricValues.openFreeHours = openFreeHours;
  state.metricValues.busiestDayHours = busiestHours;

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
    const cleanTitle = normalizeSinglePartTitle(busy.title || "Busy Time");
    const catInfo = classifyBlockCategory(cleanTitle, "fixed", "busy");
    if (!state.feedVisibility[catInfo.key] && !state.feedVisibility.fixed) continue;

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
    const entryType = blk.entry_type || (task && task.entry_type) || "academic_task";
    const catInfo = classifyBlockCategory(cleanTitle, "scheduled", "", entryType);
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
      entry_type: entryType,
      group_id: blk.group_id || (task && task.group_id) || null,
      group_order: blk.group_order || (task && task.group_order) || null,
      recurrence_rule: blk.recurrence_rule || (task && task.recurrence_rule) || null,
      series_id: blk.series_id || (task && task.series_id) || null,
      task,
    });
  }

  for (const d of days) {
    d.items.sort((a, b) => a.start_time.localeCompare(b.start_time));
  }
  return days;
}

// =====================================================================
// PART 3.1: OVERLAP COLUMN SPLITTING & PROPORTIONAL 2D TIME-GRID
// =====================================================================

/**
 * Computes side-by-side column positions (`colIndex`, `colCount`, `hasConflict`) for
 * overlapping blocks within a single day column.
 */
function layoutOverlappingDayItems(items) {
  const positioned = items.map((item) => {
    const startMin = isoToMinutesFromMidnight(item.start_time);
    const endMin = Math.max(startMin + 15, isoToMinutesFromMidnight(item.end_time));
    return { item, startMin, endMin, colIndex: 0, colCount: 1, hasConflict: false };
  });

  positioned.sort((a, b) => a.startMin - b.startMin || (b.endMin - b.startMin) - (a.endMin - a.startMin));

  // Partition into connected overlap clusters
  let cluster = [];
  let clusterMaxEnd = -1;

  const finalizeCluster = (grp) => {
    if (!grp.length) return;
    const colsEnd = [];
    for (const node of grp) {
      let placedCol = -1;
      for (let c = 0; c < colsEnd.length; c += 1) {
        if (colsEnd[c] <= node.startMin) {
          placedCol = c;
          colsEnd[c] = node.endMin;
          break;
        }
      }
      if (placedCol === -1) {
        placedCol = colsEnd.length;
        colsEnd.push(node.endMin);
      }
      node.colIndex = placedCol;
    }
    const totalCols = colsEnd.length;
    for (const node of grp) {
      node.colCount = totalCols;
      node.hasConflict = totalCols > 1;
    }
  };

  for (const p of positioned) {
    if (!cluster.length || p.startMin < clusterMaxEnd) {
      cluster.push(p);
      clusterMaxEnd = Math.max(clusterMaxEnd, p.endMin);
    } else {
      finalizeCluster(cluster);
      cluster = [p];
      clusterMaxEnd = p.endMin;
    }
  }
  finalizeCluster(cluster);
  return positioned;
}

function setChainHighlight(groupId, active) {
  if (!groupId) return;
  document.querySelectorAll(`[data-group-id="${CSS.escape(groupId)}"]`).forEach((node) => {
    node.classList.toggle("is-chain-highlighted", active);
  });
}

/**
 * Attaches direct pointer drag-to-move (vertical + horizontal across day columns)
 * and bottom-edge duration resize with tactile physics, live snap previews,
 * floating timestamp pill, and Esc cancellation.
 */
function attachGridBlockInteractions(blockEl, item) {
  if (item.kind !== "scheduled") return;
  const resizeHandle = blockEl.querySelector(".block-resize-handle");

  // 1. Bottom-Edge Duration Resize with 15-minute increments & live duration pill
  if (resizeHandle) {
    resizeHandle.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      e.preventDefault();
      closeBlockPopover(true);
      closeContextMenu();
      const colEl = blockEl.parentElement;
      if (!colEl) return;

      const startY = e.clientY;
      const origDuration = Number(item.duration_minutes || 60);
      const startMin = isoToMinutesFromMidnight(item.start_time);
      let newDuration = origDuration;
      let cancelled = false;

      const timeLabelEl = blockEl.querySelector(".gcal-block-time");

      // Floating live duration tooltip pill
      const tooltipPill = el(
        "div",
        { class: "drag-timestamp-pill" },
        `${minutesToHHMM(startMin)} – ${minutesToHHMM(startMin + origDuration)} (${origDuration}m)`,
      );
      blockEl.appendChild(tooltipPill);

      const onMove = (moveEv) => {
        if (cancelled) return;
        const deltaPx = moveEv.clientY - startY;
        const deltaMins = snapMinutes15((deltaPx / state.pxPerHour) * 60);
        newDuration = Math.max(15, Math.min(24 * 60 - startMin, origDuration + deltaMins));
        const heightPx = Math.max(22, (newDuration / 60) * state.pxPerHour);
        blockEl.style.height = `${Math.round(heightPx)}px`;
        const timeText = `${minutesToHHMM(startMin)} – ${minutesToHHMM(startMin + newDuration)} (${newDuration}m)`;
        if (timeLabelEl) {
          timeLabelEl.textContent = timeText;
        }
        tooltipPill.textContent = timeText;
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("keydown", onKey);
        tooltipPill.remove();
      };

      const onKey = (keyEv) => {
        if (keyEv.key === "Escape") {
          cancelled = true;
          cleanup();
          renderTimetable();
        }
      };

      const onUp = async () => {
        cleanup();
        if (cancelled || newDuration === origDuration) {
          renderTimetable();
          return;
        }
        pushUndoSnapshot(`Resize '${item.title}'`);
        try {
          await fetchJson("/api/block/update", {
            method: "POST",
            body: JSON.stringify({
              block_id: item.block_id,
              task_id: item.task_id,
              title: item.title,
              date: item.start_time.slice(0, 10),
              start_time: item.start_time.slice(11, 16),
              duration_minutes: newDuration,
              ripple_group: true,
              allow_overlap: true,
              reference_now: effectiveReferenceNow(),
            }),
          });
          await loadActiveScheduleView();
          showToast(`Resized '${item.title}' to ${newDuration} mins`);
        } catch (err) {
          showToast(err.message, { log: false });
          renderTimetable();
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("keydown", onKey);
    });
  }

  // 2. Direct Pointer Drag-to-Move across 24h Grid (Lift, Magnetic Ghost, Live Pill, FLIP Drop)
  blockEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return; // Only primary left-click drags
    if (e.target.closest(".block-resize-handle")) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const origStartMin = isoToMinutesFromMidnight(item.start_time);
    const durMins = Number(item.duration_minutes || 60);
    const origDateKey = item.start_time.slice(0, 10);

    let isDragging = false;
    let cancelled = false;
    let ghostEl = null;
    let timestampPill = null;
    let targetDateKey = origDateKey;
    let targetStartMin = origStartMin;
    let autoScrollRaf = null;

    const scrollContainer = document.querySelector(".gcal-week-container");

    const onMove = (moveEv) => {
      if (cancelled) return;
      const dx = moveEv.clientX - startX;
      const dy = moveEv.clientY - startY;
      if (!isDragging && Math.hypot(dx, dy) < 6) return;

      if (!isDragging) {
        isDragging = true;
        closeBlockPopover(true);
        closeContextMenu();
        blockEl.classList.add("is-drag-origin");

        // Lift chained blocks if part of group_id
        if (item.group_id) {
          document.querySelectorAll(`[data-group-id="${CSS.escape(item.group_id)}"]`).forEach((n) => {
            if (n !== blockEl) n.classList.add("is-chain-lifted");
          });
        }

        ghostEl = el("div", { class: "gcal-drag-ghost" });
        timestampPill = el("div", { class: "drag-timestamp-pill" });
        ghostEl.appendChild(timestampPill);
      }

      // Auto-scroll when near top or bottom 60px of the grid container
      if (scrollContainer) {
        const cRect = scrollContainer.getBoundingClientRect();
        if (moveEv.clientY < cRect.top + 60) {
          scrollContainer.scrollTop -= 10;
        } else if (moveEv.clientY > cRect.bottom - 60) {
          scrollContainer.scrollTop += 10;
        }
      }

      // Identify which day column pointer is currently over
      const dayCols = Array.from(document.querySelectorAll(".gcal-day-col"));
      let hoveredCol = dayCols.find((col) => {
        const r = col.getBoundingClientRect();
        return moveEv.clientX >= r.left && moveEv.clientX <= r.right;
      });
      if (!hoveredCol) {
        hoveredCol = blockEl.parentElement;
      }
      if (!hoveredCol) return;

      targetDateKey = hoveredCol.dataset.dateKey || origDateKey;
      const colRect = hoveredCol.getBoundingClientRect();
      const relY = Math.max(0, Math.min(colRect.height - 10, moveEv.clientY - colRect.top));
      const rawMinsFromGridTop = (relY / state.pxPerHour) * 60;
      const snappedOffset = snapMinutes15(rawMinsFromGridTop);
      targetStartMin = Math.max(
        GRID_START_HOUR * 60,
        Math.min(GRID_END_HOUR * 60 - durMins, GRID_START_HOUR * 60 + snappedOffset),
      );

      const topPx = ((targetStartMin - GRID_START_HOUR * 60) / 60) * state.pxPerHour;
      const heightPx = Math.max(22, (durMins / 60) * state.pxPerHour);

      if (ghostEl.parentElement !== hoveredCol) {
        hoveredCol.appendChild(ghostEl);
      }
      ghostEl.style.top = `${Math.round(topPx)}px`;
      ghostEl.style.height = `${Math.round(heightPx)}px`;

      // Check whether slot overlaps with any locked FixedSlot
      const targetDayObj = state.weekData ? buildDayItems(state.weekData).find((d) => d.dateKey === targetDateKey) : null;
      let hasConflictWithFixed = false;
      if (targetDayObj) {
        const candidateEnd = targetStartMin + durMins;
        for (const it of targetDayObj.items) {
          if (it.kind !== "scheduled") {
            const fStart = isoToMinutesFromMidnight(it.start_time);
            const fEnd = isoToMinutesFromMidnight(it.end_time);
            if (Math.max(targetStartMin, fStart) < Math.min(candidateEnd, fEnd)) {
              hasConflictWithFixed = true;
              break;
            }
          }
        }
      }

      ghostEl.classList.toggle("is-conflict", hasConflictWithFixed);
      ghostEl.classList.toggle("is-valid", !hasConflictWithFixed);

      const dayAbbr = targetDayObj ? targetDayObj.dayName : targetDateKey.slice(5);
      const timeRangeText = `${dayAbbr} · ${minutesToHHMM(targetStartMin)} – ${minutesToHHMM(targetStartMin + durMins)} (${durMins}m)`;
      timestampPill.textContent = hasConflictWithFixed ? `${timeRangeText} — Conflicts with fixed schedule` : timeRangeText;
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
      if (ghostEl && ghostEl.parentElement) ghostEl.remove();
      blockEl.classList.remove("is-drag-origin");
      if (item.group_id) {
        document.querySelectorAll(`[data-group-id="${CSS.escape(item.group_id)}"]`).forEach((n) => {
          n.classList.remove("is-chain-lifted");
        });
      }
    };

    const onKey = (keyEv) => {
      if (keyEv.key === "Escape" && isDragging) {
        cancelled = true;
        cleanup();
        renderTimetable();
      }
    };

    const onUp = async (upEv) => {
      const wasDragging = isDragging;
      cleanup();
      if (cancelled) return;
      if (!wasDragging) {
        openBlockPopover(item, blockEl, upEv);
        return;
      }
      if (targetDateKey === origDateKey && targetStartMin === origStartMin) {
        return;
      }
      pushUndoSnapshot(`Move '${item.title}'`);
      const newStartHHMM = minutesToHHMM(targetStartMin);
      try {
        const res = await fetchJson("/api/block/update", {
          method: "POST",
          body: JSON.stringify({
            block_id: item.block_id,
            task_id: item.task_id,
            title: item.title,
            date: targetDateKey,
            start_time: newStartHHMM,
            duration_minutes: durMins,
            ripple_group: true,
            allow_overlap: true,
            reference_now: effectiveReferenceNow(),
          }),
        });
        await loadActiveScheduleView();
        showToast(res.message || `Moved '${item.title}' to ${targetDateKey} · ${newStartHHMM}`);
      } catch (err) {
        showToast(err.message, { log: false });
        renderTimetable();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
  });
}

function renderWeekTimeGrid(days) {
  const gridHost = clearNode($("#grid-view"));
  if (!gridHost) return;

  const barColors = ["#34D399", "#A371F7", "#529CCA", "#34D399", "#529CCA", "#34D399", "#529CCA"];

  // 1. Top Day Header Row (with workload bars, NO overlapping "+ Add here" buttons)
  const headerRow = el(
    "div",
    { class: "gcal-header-row" },
    el("div", { class: "gcal-corner-cell" }, "GMT+7"),
  );

  days.forEach((day, colIdx) => {
    const dayDateLabel = day.dateKey.slice(5);
    const dayTotalMins = day.items.reduce((acc, it) => acc + (it.duration_minutes || 60), 0);
    const loadPct = Math.min(100, Math.max(14, Math.round((dayTotalMins / 420) * 100)));

    const dayHeader = el(
      "div",
      {
        class: `gcal-day-header${day.isToday ? " is-today" : ""}`,
        dataset: { dateKey: day.dateKey },
        title: `Right-click empty space or click date header to add tasks on ${day.dayName}`,
        oncontextmenu: (e) => {
          e.preventDefault();
          e.stopPropagation();
          openContextMenu({
            clientX: e.clientX,
            clientY: e.clientY,
            type: "empty",
            payload: {
              dateIso: day.dateKey,
              startHHMM: "09:00",
              clientX: e.clientX,
              clientY: e.clientY,
            },
          });
        },
      },
      el(
        "div",
        { class: "gcal-day-header-top" },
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

    // Allow dropping Task Pool cards onto the day header to auto-find an open slot on that day
    dayHeader.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    });
    dayHeader.addEventListener("drop", (e) => {
      e.preventDefault();
      const poolId = e.dataTransfer.getData("application/x-planner-pool-id");
      const poolItem = state.taskPool.find((t) => t.id === poolId);
      if (poolItem) {
        schedulePoolTaskDirect(poolItem, day.dateKey, "auto");
      }
    });

    headerRow.append(dayHeader);
  });

  // 2. Full 24-Hour Vertical Time Grid (00:00 to 24:00)
  const pxHr = state.pxPerHour || DEFAULT_PX_PER_HOUR;
  const timeAxis = el("div", { class: "gcal-time-axis" });
  for (let h = GRID_START_HOUR; h <= GRID_END_HOUR; h += 1) {
    const topPx = (h - GRID_START_HOUR) * pxHr;
    timeAxis.append(
      el(
        "span",
        { class: "gcal-hour-label", style: `top: ${topPx}px;` },
        `${pad2(h)}:00`,
      ),
    );
  }

  const gridBody = el("div", { class: "gcal-grid-body", style: `height: ${24 * pxHr}px;` }, timeAxis);
  const now = new Date();
  const nowTotalMins = now.getHours() * 60 + now.getMinutes();

  days.forEach((day) => {
    const dayCol = el("div", {
      class: `gcal-day-col${day.isToday ? " is-today" : ""}`,
      dataset: { dateKey: day.dateKey },
      oncontextmenu: (e) => {
        if (e.target !== dayCol) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = dayCol.getBoundingClientRect();
        const relY = Math.max(0, moveClamp(e.clientY - rect.top, 0, rect.height));
        const minsFromGridStart = snapMinutes15((relY / pxHr) * 60);
        const snappedStartMin = Math.max(
          GRID_START_HOUR * 60,
          Math.min((GRID_END_HOUR - 1) * 60, GRID_START_HOUR * 60 + minsFromGridStart),
        );
        const startHHMM = minutesToHHMM(snappedStartMin);
        openContextMenu({
          clientX: e.clientX,
          clientY: e.clientY,
          type: "empty",
          payload: {
            dateIso: day.dateKey,
            startHHMM,
            clientX: e.clientX,
            clientY: e.clientY,
          },
        });
      },
    });

    // Right-click ONLY for "Create event" on empty grid slots (left-click only dismisses context menus/popovers)
    dayCol.addEventListener("click", (e) => {
      if (e.target !== dayCol) return;
      closeContextMenu();
      closeBlockPopover();
      closeQuickCreatePopover();
    });

    // Dropping a Task Pool card onto a specific Y coordinate on the 2D column schedules at that exact 15m slot
    dayCol.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      dayCol.classList.add("is-drop-target");
    });
    dayCol.addEventListener("dragleave", () => {
      dayCol.classList.remove("is-drop-target");
    });
    dayCol.addEventListener("drop", (e) => {
      e.preventDefault();
      dayCol.classList.remove("is-drop-target");
      const poolId = e.dataTransfer.getData("application/x-planner-pool-id");
      const poolItem = state.taskPool.find((t) => t.id === poolId);
      if (!poolItem) return;
      const rect = dayCol.getBoundingClientRect();
      const relY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const snappedOffset = snapMinutes15((relY / pxHr) * 60);
      const dropStartMin = Math.max(
        GRID_START_HOUR * 60,
        Math.min(GRID_END_HOUR * 60 - (poolItem.minutes || 45), GRID_START_HOUR * 60 + snappedOffset),
      );
      schedulePoolTaskDirect(poolItem, day.dateKey, minutesToHHMM(dropStartMin));
    });

    // Position every block proportionally with automatic overlap side-by-side column splitting
    const positionedItems = layoutOverlappingDayItems(day.items);
    const chainPositionsByGroup = new Map();

    for (const pos of positionedItems) {
      const { item, startMin, endMin, colIndex, colCount, hasConflict } = pos;
      const clampedStart = Math.max(GRID_START_HOUR * 60, Math.min(GRID_END_HOUR * 60 - 15, startMin));
      const durationMins = Math.max(15, endMin - startMin);
      const topPx = ((clampedStart - GRID_START_HOUR * 60) / 60) * pxHr;
      const heightPx = Math.max(22, (durationMins / 60) * pxHr);

      if (item.group_id) {
        if (!chainPositionsByGroup.has(item.group_id)) {
          chainPositionsByGroup.set(item.group_id, []);
        }
        chainPositionsByGroup.get(item.group_id).push({
          topPx,
          bottomPx: topPx + heightPx,
          order: item.group_order || 1,
        });
      }

      const widthCalc = colCount > 1 ? `calc((100% - 6px) / ${colCount})` : "calc(100% - 6px)";
      const leftCalc = colCount > 1 ? `calc(3px + ${colIndex} * ((100% - 6px) / ${colCount}))` : "3px";

      const isScheduled = item.kind === "scheduled";
      const isCompleted = isScheduled && state.completedBlockIds.has(item.block_id);
      const isPinned = isScheduled && state.pinnedBlockIds.has(item.block_id);
      const catInfo = item.catInfo || classifyBlockCategory(item.title, item.kind, item.category);

      const badges = [];
      if (item.entry_type === "personal_commitment") {
        badges.push(el("span", { class: "seq-chain-badge", title: "Personal Commitment" }, "Commitment"));
      }
      if (item.group_id) {
        badges.push(
          el(
            "span",
            { class: "seq-chain-badge", title: `Linked Sequence ${item.group_id}` },
            createChainSvg(),
            `#${item.group_order || 1}`,
          ),
        );
      }
      const recLabel = formatRecurrenceRuleLabel(item.recurrence_rule);
      if (recLabel) {
        badges.push(
          el(
            "span",
            { class: "recur-pill-badge", title: `Repeats ${recLabel.toLowerCase()}` },
            createRepeatSvg(),
            recLabel === "DAILY" ? "Daily" : "",
          ),
        );
      }
      if (isPinned) {
        badges.push(el("span", { class: "seq-chain-badge" }, "PIN"));
      }

      const blockNode = el(
        "div",
        {
          class: [
            "gcal-time-block",
            isScheduled ? `card-study-block ${catInfo.cardClass}` : `card-fixed-slot ${catInfo.cardClass}`,
            isCompleted ? "is-completed" : "",
            isPinned ? "is-pinned" : "",
            hasConflict ? "is-overlapping-conflict" : "",
            // v11: a block under 45 min is too short for "time line + title"; show the title on one line.
            Number(item.duration_minutes || 0) < 45 ? "is-compact" : "",
          ]
            .filter(Boolean)
            .join(" "),
          dataset: {
            ...(isScheduled ? { blockId: item.block_id } : { eventId: item.event_id || "" }),
            ...(item.group_id ? { groupId: item.group_id } : {}),
          },
          style: `top: ${Math.round(topPx)}px; height: ${Math.round(heightPx)}px; left: ${leftCalc}; width: ${widthCalc};`,
          title: `${item.title} · ${formatTimeRange(item.start_time, item.end_time)} (${item.duration_minutes}m)`,
          oncontextmenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
            openContextMenu({
              clientX: e.clientX,
              clientY: e.clientY,
              type: isScheduled ? "scheduled" : "fixed",
              payload: item,
            });
          },
        },
        el(
          "div",
          { class: "gcal-block-header" },
          el("span", { class: "gcal-block-time" }, `${formatTimeRange(item.start_time, item.end_time)} (${item.duration_minutes}m)`),
          badges.length ? el("span", { class: "gcal-block-badges" }, badges) : null,
        ),
        el("span", { class: "gcal-block-title card-title-text" }, item.title),
        isScheduled ? el("div", { class: "block-resize-handle", title: "Drag bottom edge to resize duration" }) : null,
      );

      if (item.group_id) {
        blockNode.addEventListener("mouseenter", () => setChainHighlight(item.group_id, true));
        blockNode.addEventListener("mouseleave", () => setChainHighlight(item.group_id, false));
      }

      if (isScheduled) {
        attachGridBlockInteractions(blockNode, item);
      } else {
        blockNode.addEventListener("click", (e) => {
          e.stopPropagation();
          openBlockPopover(item, blockNode, e);
        });
      }

      dayCol.append(blockNode);
    }

    // Draw vertical connector line between sequentially chained tasks on this day
    for (const [, chainPts] of chainPositionsByGroup.entries()) {
      if (chainPts.length > 1) {
        chainPts.sort((a, b) => a.topPx - b.topPx);
        for (let ci = 0; ci < chainPts.length - 1; ci += 1) {
          const fromBottom = chainPts[ci].bottomPx;
          const toTop = chainPts[ci + 1].topPx;
          const spanPx = Math.max(4, toTop - fromBottom + 6);
          dayCol.append(
            el("div", {
              class: "gcal-chain-connector",
              style: `left: 10px; top: ${Math.round(fromBottom - 2)}px; height: ${Math.round(spanPx)}px;`,
              "aria-hidden": "true",
            }),
          );
        }
      }
    }

    // Glowing live current-time line across Today's column (00:00 - 24:00 scale)
    if (day.isToday && nowTotalMins >= 0 && nowTotalMins <= 1440) {
      const nowTopPx = (nowTotalMins / 60) * pxHr;
      dayCol.append(
        el(
          "div",
          { class: "gcal-now-line", style: `top: ${Math.round(nowTopPx)}px;` },
          el("span", { class: "gcal-now-dot" }),
          el("span", { class: "gcal-now-tag" }, `${pad2(now.getHours())}:${pad2(now.getMinutes())}`),
        ),
      );
    }

    gridBody.append(dayCol);
  });

  gridHost.append(headerRow, el("div", { class: "gcal-grid-scroll" }, gridBody));

  // Auto-scroll smoothly to 06:30 on initial load so daytime hours are centered
  if (!state.hasAutoScrolledGrid) {
    state.hasAutoScrolledGrid = true;
    requestAnimationFrame(() => {
      const targetScrollPx = 6.5 * pxHr;
      gridHost.scrollTo({ top: targetScrollPx, behavior: "smooth" });
    });
  }
}

function moveClamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// =====================================================================
// PART 3.2: WHOLE MONTH BOARD VIEW (7-COLUMN CALENDAR MATRIX)
// =====================================================================

function syncCalendarViewContainers() {
  const currentView = state.viewMode === "grid" ? "week" : state.viewMode;
  const gridViewEl = $("#grid-view");
  const monthViewEl = $("#month-view");
  const agendaViewEl = $("#agenda-view");

  const isWeek = currentView === "week";
  const isMonth = currentView === "month";
  const isAgenda = currentView === "agenda";

  if (gridViewEl) {
    gridViewEl.hidden = !isWeek;
    gridViewEl.classList.toggle("hidden", !isWeek);
    gridViewEl.style.display = isWeek ? "flex" : "none";
  }
  if (monthViewEl) {
    monthViewEl.hidden = !isMonth;
    monthViewEl.classList.toggle("hidden", !isMonth);
    monthViewEl.style.display = isMonth ? "flex" : "none";
  }
  if (agendaViewEl) {
    agendaViewEl.hidden = !isAgenda;
    agendaViewEl.classList.toggle("hidden", !isAgenda);
    agendaViewEl.style.display = isAgenda ? "flex" : "none";
  }
}

function closeMonthDayPopover() {
  const existing = $("#month-day-overflow-popover");
  if (existing) existing.remove();
}

function openMonthDayPopover(dateKey, items, anchorBtn) {
  closeMonthDayPopover();
  closeContextMenu();
  closeBlockPopover(true);
  closeQuickCreatePopover();

  const dObj = new Date(dateKey + "T00:00:00");
  const jsDay = dObj.getDay();
  const dayName = DAY_NAMES[jsDay === 0 ? 6 : jsDay - 1];

  const listEl = el("div", { class: "month-day-popover-list" });
  for (const item of items) {
    const isSched = item.kind === "scheduled";
    const isCompleted = isSched && state.completedBlockIds.has(item.block_id);
    const pill = el(
      "div",
      {
        class: `month-task-pill ${item.catInfo.cardClass}${isCompleted ? " is-completed" : ""}`,
        title: `${formatTimeRange(item.start_time, item.end_time)} · ${item.title} (Right-click for options)`,
        dataset: isSched ? { blockId: item.block_id } : { eventId: item.event_id || "" },
        onclick: (e) => {
          e.stopPropagation();
          closeMonthDayPopover();
          openBlockPopover(item, anchorBtn, e);
        },
        oncontextmenu: (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeMonthDayPopover();
          openContextMenu({
            clientX: e.clientX,
            clientY: e.clientY,
            type: isSched ? "scheduled" : "fixed",
            payload: item,
          });
        },
      },
      `${item.start_time.slice(11, 16)} ${item.title}`,
    );
    listEl.append(pill);
  }

  const pop = el(
    "div",
    {
      id: "month-day-overflow-popover",
      class: "month-day-popover",
      role: "dialog",
      "aria-label": `Events on ${dateKey}`,
      onclick: (e) => e.stopPropagation(),
    },
    el(
      "div",
      { class: "month-day-popover-header" },
      el("span", { class: "month-day-popover-title" }, `${dayName} · ${dateKey} (${items.length})`),
      el(
        "button",
        {
          type: "button",
          class: "icon-close-btn",
          "aria-label": "Close",
          onclick: (e) => {
            e.stopPropagation();
            closeMonthDayPopover();
          },
        },
        "×",
      ),
    ),
    listEl,
  );

  document.body.appendChild(pop);
  const rect = anchorBtn.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = Math.max(12, Math.min(rect.left, vw - popRect.width - 12));
  let top = rect.bottom + 6;
  if (top + popRect.height > vh - 12) {
    top = Math.max(12, rect.top - popRect.height - 6);
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

async function loadMonthSchedule() {
  const { year, month } = state.monthYear;
  const refNow = effectiveReferenceNow();
  const data = await fetchJson(
    `/api/schedule/month?year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}&reference_now=${encodeURIComponent(refNow)}`,
  );
  state.monthData = data;
  renderMonthBoard();
}

function renderMonthBoard() {
  closeMonthDayPopover();
  const host = clearNode($("#month-view"));
  if (!host || !state.monthData) return;

  const { year, month, grid_start: gridStart } = state.monthData;
  $("#canvas-main-title").textContent = `${FULL_MONTHS[month - 1]} ${year}`;
  $("#week-range-label").textContent = `${state.monthData.grid_start} – ${state.monthData.grid_end}`;

  // Recalculate KPI summary metrics and sparklines for Month view
  const monthDaysForKPI = [];
  const daysInMonthCount = new Date(year, month, 0).getDate();
  for (let d = 1; d <= daysInMonthCount; d += 1) {
    const dk = `${year}-${pad2(month)}-${pad2(d)}`;
    const dObj = new Date(dk + "T00:00:00");
    const jsDay = dObj.getDay();
    const dayName = DAY_NAMES[jsDay === 0 ? 6 : jsDay - 1];
    monthDaysForKPI.push({
      dateKey: dk,
      dayName,
      items: [],
    });
  }
  const kpiMap = new Map(monthDaysForKPI.map((d) => [d.dateKey, d.items]));
  for (const blk of state.monthData.blocks || []) {
    const dk = blk.start_time.slice(0, 10);
    if (kpiMap.has(dk)) {
      kpiMap.get(dk).push({
        kind: "scheduled",
        block_id: blk.block_id,
        duration_minutes: blk.duration_minutes,
        start_time: blk.start_time,
        end_time: blk.end_time,
      });
    }
  }
  for (const slot of state.monthData.fixed_slots || []) {
    if (slot.category === "sleep") continue;
    const dk = slot.start_time.slice(0, 10);
    if (kpiMap.has(dk)) {
      kpiMap.get(dk).push({
        kind: "fixed",
        duration_minutes: Math.max(15, Math.round((new Date(slot.end_time) - new Date(slot.start_time)) / 60000)),
        start_time: slot.start_time,
        end_time: slot.end_time,
      });
    }
  }
  for (const busy of state.monthData.busy_slots || []) {
    const dk = busy.start_time.slice(0, 10);
    if (kpiMap.has(dk)) {
      kpiMap.get(dk).push({
        kind: "fixed",
        duration_minutes: Math.max(15, Math.round((new Date(busy.end_time) - new Date(busy.start_time)) / 60000)),
        start_time: busy.start_time,
        end_time: busy.end_time,
      });
    }
  }
  updateOverviewAndGoals(monthDaysForKPI);

  const weekdaysHeader = el(
    "div",
    { class: "month-weekdays-header" },
    DAY_NAMES.map((dn) => el("div", { class: "month-weekday-cell" }, dn)),
  );

  const byDate = new Map();
  for (let i = 0; i < 42; i += 1) {
    const dateKey = addDaysIso(gridStart, i);
    byDate.set(dateKey, []);
  }

  const tasksById = new Map((state.monthData.tasks || []).map((t) => [t.task_id, t]));

  for (const slot of state.monthData.fixed_slots || []) {
    if (slot.category === "sleep") continue;
    const dk = slot.start_time.slice(0, 10);
    if (!byDate.has(dk)) continue;
    const cleanTitle = normalizeSinglePartTitle(slot.title);
    const catInfo = classifyBlockCategory(cleanTitle, "fixed", slot.category);
    if (!state.feedVisibility[catInfo.key] && !state.feedVisibility.fixed) continue;
    byDate.get(dk).push({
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

  for (const busy of state.monthData.busy_slots || []) {
    const dk = busy.start_time.slice(0, 10);
    if (!byDate.has(dk)) continue;
    const cleanTitle = normalizeSinglePartTitle(busy.title || "Busy Time");
    const catInfo = classifyBlockCategory(cleanTitle, "fixed", "busy");
    if (!state.feedVisibility[catInfo.key] && !state.feedVisibility.fixed) continue;
    byDate.get(dk).push({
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

  for (const blk of state.monthData.blocks || []) {
    const dk = blk.start_time.slice(0, 10);
    if (!byDate.has(dk)) continue;
    const task = tasksById.get(blk.task_id);
    const cleanTitle = normalizeSinglePartTitle(blk.title);
    const entryType = blk.entry_type || (task && task.entry_type) || "academic_task";
    const catInfo = classifyBlockCategory(cleanTitle, "scheduled", "", entryType);
    if (!state.feedVisibility[catInfo.key]) continue;
    byDate.get(dk).push({
      kind: "scheduled",
      block_id: blk.block_id,
      task_id: blk.task_id,
      start_time: blk.start_time,
      end_time: blk.end_time,
      title: cleanTitle,
      catInfo,
      duration_minutes: blk.duration_minutes,
      entry_type: entryType,
      group_id: blk.group_id,
      group_order: blk.group_order,
      recurrence_rule: blk.recurrence_rule,
      series_id: blk.series_id,
      task,
    });
  }

  const todayIso = toLocalDateIso(new Date());
  const matrixGrid = el("div", { class: "month-matrix-grid" });

  for (const [dateKey, items] of byDate.entries()) {
    items.sort((a, b) => a.start_time.localeCompare(b.start_time));
    const cellMonth = Number(dateKey.slice(5, 7));
    const isOutside = cellMonth !== month;
    const isToday = dateKey === todayIso;
    const isExpanded = state.expandedMonthDates.has(dateKey);
    const maxVisible = isExpanded ? items.length : 3;
    const visibleItems = items.slice(0, maxVisible);
    const overflowCount = items.length - visibleItems.length;

    const pillsContainer = el("div", { class: "month-pills-list" });
    for (const item of visibleItems) {
      const isSched = item.kind === "scheduled";
      const isCompleted = isSched && state.completedBlockIds.has(item.block_id);
      const pill = el(
        "div",
        {
          class: `month-task-pill ${item.catInfo.cardClass}${isCompleted ? " is-completed" : ""}`,
          title: `${formatTimeRange(item.start_time, item.end_time)} · ${item.title} (Right-click for options)`,
          draggable: isSched ? "true" : "false",
          dataset: isSched ? { blockId: item.block_id } : { eventId: item.event_id || "" },
          onclick: (e) => {
            e.stopPropagation();
            closeContextMenu();
            closeMonthDayPopover();
            openBlockPopover(item, e.currentTarget, e);
          },
          oncontextmenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
            closeMonthDayPopover();
            openContextMenu({
              clientX: e.clientX,
              clientY: e.clientY,
              type: isSched ? "scheduled" : "fixed",
              payload: item,
            });
          },
        },
        `${item.start_time.slice(11, 16)} ${item.title}`,
      );

      if (isSched) {
        pill.addEventListener("dragstart", (e) => {
          e.stopPropagation();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("application/x-planner-block-id", item.block_id);
          e.dataTransfer.setData("application/x-planner-block-item", JSON.stringify({
            block_id: item.block_id,
            task_id: item.task_id,
            title: item.title,
            duration_minutes: item.duration_minutes,
            origDate: item.start_time.slice(0, 10),
            origStart: item.start_time.slice(11, 16),
          }));
        });
      }

      pillsContainer.append(pill);
    }

    if (overflowCount > 0) {
      pillsContainer.append(
        el(
          "button",
          {
            type: "button",
            class: "month-more-btn",
            onclick: (e) => {
              e.stopPropagation();
              openMonthDayPopover(dateKey, items, e.currentTarget);
            },
          },
          `+${overflowCount} more`,
        ),
      );
    }

    const dObj = new Date(dateKey + "T00:00:00");
    const jsDay = dObj.getDay();
    const dayShort = DAY_NAMES[jsDay === 0 ? 6 : jsDay - 1];
    const dayBadgeText = isToday ? `${dayShort} ${dateKey.slice(5, 10)}` : dateKey.slice(8, 10);

    const cell = el(
      "div",
      {
        class: [
          "month-day-cell",
          isOutside ? "is-outside-month" : "",
          isToday ? "is-today" : "",
        ]
          .filter(Boolean)
          .join(" "),
        dataset: { dateKey },
        oncontextmenu: (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeMonthDayPopover();
          openContextMenu({
            clientX: e.clientX,
            clientY: e.clientY,
            type: "empty",
            payload: {
              dateIso: dateKey,
              startHHMM: "09:00",
              clientX: e.clientX,
              clientY: e.clientY,
            },
          });
        },
        onclick: () => {
          closeContextMenu();
          closeMonthDayPopover();
          closeBlockPopover();
          closeQuickCreatePopover();
        },
      },
      el(
        "div",
        {
          class: "month-day-top",
          title: "Click date number to jump to Week view for this date",
          onclick: (e) => {
            e.stopPropagation();
            closeContextMenu();
            closeMonthDayPopover();
            const cellDate = new Date(dateKey + "T00:00:00");
            state.weekStart = getCurrentWeekMondayIso(cellDate);
            switchCalendarViewMode("grid");
          },
        },
        el("span", { class: "month-day-num" }, dayBadgeText),
        items.length ? el("span", { class: "month-day-count-badge" }, `${items.length}`) : null,
      ),
      pillsContainer,
    );

    cell.addEventListener("dragover", (e) => {
      e.preventDefault();
      cell.classList.add("is-drop-target");
    });
    cell.addEventListener("dragleave", () => {
      cell.classList.remove("is-drop-target");
    });
    cell.addEventListener("drop", async (e) => {
      e.preventDefault();
      cell.classList.remove("is-drop-target");

      // Check if dragging an existing block pill from month view
      const blockItemRaw = e.dataTransfer.getData("application/x-planner-block-item");
      if (blockItemRaw) {
        try {
          const bInfo = JSON.parse(blockItemRaw);
          if (bInfo.origDate !== dateKey) {
            pushUndoSnapshot(`Move '${bInfo.title}'`);
            await fetchJson("/api/block/update", {
              method: "POST",
              body: JSON.stringify({
                block_id: bInfo.block_id,
                task_id: bInfo.task_id,
                title: bInfo.title,
                date: dateKey,
                start_time: bInfo.origStart,
                duration_minutes: bInfo.duration_minutes,
                ripple_group: true,
                allow_overlap: true,
                reference_now: effectiveReferenceNow(),
              }),
            });
            await loadMonthSchedule();
            showToast(`Moved '${bInfo.title}' to ${dateKey}`);
          }
        } catch (err) {
          showToast(err.message, { log: false });
        }
        return;
      }

      const poolId = e.dataTransfer.getData("application/x-planner-pool-id");
      const poolItem = state.taskPool.find((t) => t.id === poolId);
      if (poolItem) {
        schedulePoolTaskDirect(poolItem, dateKey, "auto");
      }
    });

    matrixGrid.append(cell);
  }

  host.append(weekdaysHeader, matrixGrid);
}

// =====================================================================
// TASK DETAIL POPOVER (FULL CRUD + SEQUENTIAL CHAIN + RECURRENCE)
// =====================================================================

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
    top = spaceAbove > spaceBelow ? cardRect.top - popRect.height - 8 : cardRect.bottom + 8;
    placement = spaceAbove > spaceBelow ? "top" : "bottom";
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

function populateSequenceLinkSelect(currentItem) {
  const selectEl = $("#popover-link-target");
  const linkBtn = $("#popover-link-btn");
  const unlinkBtn = $("#popover-unlink-btn");
  const groupRow = $("#popover-group-row");
  const groupBadge = $("#popover-group-badge");
  const chainHint = $("#popover-chain-hint");
  if (!selectEl) return;

  clearNode(selectEl);

  const subsequentSameDay = getSubsequentSameDayBlocks(currentItem);
  if (subsequentSameDay.length === 0) {
    selectEl.append(el("option", { value: "" }, "No subsequent task later today..."));
    selectEl.disabled = true;
    if (linkBtn) linkBtn.disabled = true;
    if (chainHint) {
      chainHint.hidden = false;
      chainHint.textContent = "End-of-day task: no subsequent task scheduled later today to link forward.";
    }
  } else {
    selectEl.disabled = false;
    if (linkBtn) linkBtn.disabled = false;
    if (chainHint) chainHint.hidden = true;
    selectEl.append(el("option", { value: "" }, "Select next task today to link..."));
    for (const b of subsequentSameDay) {
      selectEl.append(
        el(
          "option",
          { value: b.block_id },
          `${b.start_time.slice(11, 16)} · ${normalizeSinglePartTitle(b.title)}`,
        ),
      );
    }
  }

  if (currentItem.group_id) {
    if (groupRow) groupRow.hidden = false;
    if (groupBadge) groupBadge.textContent = `${currentItem.group_id} · Step #${currentItem.group_order || 1}`;
    if (unlinkBtn) unlinkBtn.hidden = false;
  } else {
    if (groupRow) groupRow.hidden = true;
    if (unlinkBtn) unlinkBtn.hidden = true;
  }
}

function openBlockPopover(item, anchorNode, event) {
  if (event && typeof event.stopPropagation === "function") {
    event.stopPropagation();
  }
  closeQuickCreatePopover();
  const notifPop = $("#notif-popover");
  if (notifPop) notifPop.hidden = true;

  state.selectedBlock = item;
  activeAnchorCardEl = anchorNode || (event && event.currentTarget);

  const pop = $("#block-popover");
  $("#popover-time").textContent = formatTimeRange(item.start_time, item.end_time);
  $("#popover-title").textContent = item.title;
  $("#popover-delete-prompt").hidden = true;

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
    $("#popover-edit-recurrence").value = formatRecurrenceRuleLabel(item.recurrence_rule) || "NONE";
    $("#popover-edit-scope").value = item.series_id ? "all" : "this";

    const focusMain = $("#popover-focus-main");
    if (focusMain) {
      const dict = I18N_STRINGS[state.language] || I18N_STRINGS.en;
      const isFocused = state.focusMode.active && state.focusMode.blockId === item.block_id;
      focusMain.textContent = isFocused ? dict.disableFocusMode : dict.enableFocusMode;
    }

    populateSequenceLinkSelect(item);
  } else {
    $("#popover-task-section").hidden = true;
    $("#popover-fixed-section").hidden = false;
    $("#popover-fixed-category").textContent = `Locked · ${item.category || "routine"}`;
  }

  positionBlockPopover(pop, activeAnchorCardEl);
}

// ---------------- Render Agenda & Active Schedule Views ----------------
function renderAgendaList(days) {
  const agendaEl = clearNode($("#agenda-view"));
  if (!agendaEl) return;
  const activeDays = days.filter((d) => d.items.length > 0);

  if (!activeDays.length) {
    agendaEl.append(el("p", { class: "empty-state" }, "No study sessions or classes scheduled for this week."));
    return;
  }

  activeDays.forEach((day, groupIdx) => {
    const dayTitleChildren = [el("span", {}, `${day.dayName} · ${day.dateKey}`)];
    if (day.isToday) {
      dayTitleChildren.push(el("span", { class: "today-pill" }, "Today"));
    }
    const group = el(
      "div",
      {
        class: `agenda-day-group${day.isToday ? " is-today" : ""}`,
        dataset: { dateKey: day.dateKey },
        style: `animation-delay: ${groupIdx * 40}ms`,
      },
      el(
        "div",
        {
          class: "agenda-day-header",
          oncontextmenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
            openContextMenu({
              clientX: e.clientX,
              clientY: e.clientY,
              type: "empty",
              payload: {
                dateIso: day.dateKey,
                startHHMM: "09:00",
                clientX: e.clientX,
                clientY: e.clientY,
              },
            });
          },
        },
        el("span", {}, dayTitleChildren),
        el("span", {}, `${day.items.length} item(s)`),
      ),
    );

    day.items.forEach((item, cardIdx) => {
      const isScheduled = item.kind === "scheduled";
      const isCompleted = isScheduled && state.completedBlockIds.has(item.block_id);
      const isPinned = isScheduled && state.pinnedBlockIds.has(item.block_id);
      const catInfo = item.catInfo || classifyBlockCategory(item.title, item.kind, item.category);

      const tags = [el("span", { class: "duration-pill" }, `${item.duration_minutes}m`)];
      if (isScheduled) {
        if (item.entry_type === "personal_commitment") {
          tags.push(el("span", { class: "priority-tag tag-low" }, "Commitment"));
        }
        const pInfo = priorityInfo(item.task && item.task.importance);
        tags.push(el("span", { class: pInfo.cls }, pInfo.label));
        if (item.group_id) {
          tags.push(el("span", { class: "priority-tag tag-low" }, `Seq #${item.group_order || 1}`));
        }
        const recLabel = formatRecurrenceRuleLabel(item.recurrence_rule);
        if (recLabel) {
          tags.push(el("span", { class: "priority-tag tag-low" }, recLabel));
        }
        if (isPinned) {
          tags.push(el("span", { class: "priority-tag tag-medium" }, "Pinned"));
        }
        if (isCompleted) {
          tags.push(el("span", { class: "priority-tag tag-low" }, createCheckSvg("complete-check-svg"), " Completed"));
        }
      } else {
        tags.push(el("span", { class: "priority-tag tag-fixed" }, `Locked · ${item.category}`));
      }

      const cardNode = el(
        "article",
        {
          class: [
            "timetable-card",
            isScheduled ? `card-study-block ${catInfo.cardClass}` : `card-fixed-slot ${catInfo.cardClass}`,
            isCompleted ? "is-completed" : "",
            isPinned ? "is-pinned" : "",
          ]
            .filter(Boolean)
            .join(" "),
          dataset: isScheduled ? { blockId: item.block_id } : {},
          style: `animation-delay: ${groupIdx * 35 + cardIdx * 35}ms`,
          onclick: (e) => {
            closeContextMenu();
            openBlockPopover(item, e.currentTarget, e);
          },
          oncontextmenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
            openContextMenu({
              clientX: e.clientX,
              clientY: e.clientY,
              type: isScheduled ? "scheduled" : "fixed",
              payload: item,
            });
          },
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

    agendaEl.append(group);
  });
}

function renderTimetable() {
  if (!state.weekData) return;
  const days = buildDayItems(state.weekData);
  updateOverviewAndGoals(days);
  checkUpcomingTaskReminders();

  if (state.viewMode !== "month") {
    $("#canvas-main-title").textContent = "Weekly Timetable";
    const weekEnd = addDaysIso(state.weekData.week_start, 6);
    $("#week-range-label").textContent = `${state.weekData.week_start} – ${weekEnd}`;
  }

  renderWeekTimeGrid(days);
  renderAgendaList(days);
  if (state.viewMode === "month") {
    renderMonthBoard();
  }

  syncCalendarViewContainers();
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

async function loadActiveScheduleView() {
  await loadWeekSchedule();
  if (state.viewMode === "month") {
    await loadMonthSchedule();
  }
}

// =====================================================================
// PART 4: NOTION-STYLE RICH NOTES WORKSPACE (H1/H2/H3, B/I/U/S, CASE, LISTS)
// =====================================================================

function loadNotes() {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        state.notes = parsed;
        state.activeNoteId = state.notes[0].id;
        return;
      }
    }
  } catch (_) {
    // ignore
  }
  state.notes = DEFAULT_NOTE_PAGES.map((p) => ({
    ...p,
    blocks: p.blocks.map((b) => ({ ...b })),
  }));
  state.activeNoteId = state.notes[0].id;
}

let notesSyncTimer = null;

function saveNotes() {
  const ind = $("#note-autosave-indicator");
  if (ind) ind.textContent = "Saving...";
  try {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(state.notes));
  } catch (_) {
    // ignore
  }
  if (notesSyncTimer) clearTimeout(notesSyncTimer);
  notesSyncTimer = setTimeout(() => {
    fetchJson("/api/notes", {
      method: "POST",
      body: JSON.stringify({ notes: state.notes }),
    }).catch(() => null);
    if (ind) ind.textContent = "Saved";
  }, 240);
}

function getActiveNote() {
  return state.notes.find((n) => n.id === state.activeNoteId) || state.notes[0] || null;
}

function renderNotesSidebar() {
  const listEl = $("#notes-page-list");
  if (!listEl) return;
  clearNode(listEl);

  const query = (state.noteSearchQuery || "").trim().toLowerCase();
  const filtered = state.notes.filter((n) => {
    if (!query) return true;
    const inTitle = (n.title || "").toLowerCase().includes(query);
    const inBlocks = (n.blocks || []).some((b) => (b.text || "").toLowerCase().includes(query));
    return inTitle || inBlocks;
  });

  for (const page of filtered) {
    const isActive = page.id === state.activeNoteId;
    const item = el(
      "div",
      {
        class: `note-page-item${isActive ? " is-active" : ""}`,
        role: "listitem",
        onclick: () => {
          state.activeNoteId = page.id;
          state.activeNoteBlockId = (page.blocks[0] && page.blocks[0].id) || null;
          renderNotesWorkspace();
        },
      },
      el("span", { class: "note-page-item-title" }, page.title || "Untitled Study Page"),
      el("span", { class: "note-page-item-sub" }, `${(page.blocks || []).length} block(s) · ${formatRelativeTime(page.updatedAt || Date.now())}`),
    );
    listEl.append(item);
  }
}

function renderNotesEditor() {
  const page = getActiveNote();
  const container = $("#note-blocks-container");
  if (!container) return;
  clearNode(container);

  if (!page) {
    $("#note-title-input").value = "";
    $("#note-stats-meta").textContent = "0 blocks";
    return;
  }

  $("#note-title-input").value = page.title || "";
  $("#note-updated-meta").textContent = `Last edited ${formatRelativeTime(page.updatedAt || Date.now())}`;
  $("#note-stats-meta").textContent = `${page.blocks.length} block(s)`;

  let numberedIndex = 0;

  page.blocks.forEach((blk) => {
    if (blk.type === "number") {
      numberedIndex += 1;
    } else {
      numberedIndex = 0;
    }

    if (blk.type === "divider") {
      const divRow = el(
        "div",
        { class: "note-block-row", dataset: { type: "divider", blockId: blk.id } },
        el("div", { class: "note-divider-line" }),
        el(
          "button",
          {
            type: "button",
            class: "note-block-del-btn",
            title: "Remove divider",
            onclick: () => deleteNoteBlock(blk.id),
          },
          "×",
        ),
      );
      container.append(divRow);
      return;
    }

    const rowClasses = [
      "note-block-row",
      blk.bold ? "is-bold" : "",
      blk.italic ? "is-italic" : "",
      blk.underline ? "is-underline" : "",
      blk.strike ? "is-strike" : "",
      blk.type === "todo" && blk.checked ? "is-todo-done" : "",
    ]
      .filter(Boolean)
      .join(" ");

    let prefixNode = null;
    if (blk.type === "bullet") {
      prefixNode = el("span", { class: "note-block-prefix" }, "•");
    } else if (blk.type === "number") {
      prefixNode = el("span", { class: "note-block-prefix" }, `${numberedIndex}.`);
    } else if (blk.type === "todo") {
      prefixNode = el("input", {
        type: "checkbox",
        class: "note-todo-checkbox",
        checked: Boolean(blk.checked),
        onchange: (e) => {
          pushNotesUndoSnapshot("Toggle note to-do");
          blk.checked = e.target.checked;
          page.updatedAt = Date.now();
          saveNotes();
          renderNotesEditor();
        },
      });
    }

    const inputEl = el("textarea", {
      class: "note-block-input",
      rows: "1",
      placeholder: blk.type.startsWith("h") ? `Heading ${blk.type.slice(1)}...` : "Type study notes...",
      dataset: { noteBlockInput: blk.id },
      onfocus: () => {
        state.activeNoteBlockId = blk.id;
      },
      oninput: (e) => {
        pushNotesUndoSnapshot("Edit note block", 1200);
        blk.text = e.target.value;
        e.target.style.height = "auto";
        e.target.style.height = `${e.target.scrollHeight}px`;
        page.updatedAt = Date.now();
        saveNotes();
      },
      onkeydown: (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          insertNoteBlockAfter(blk.id, blk.type === "todo" ? "todo" : blk.type === "bullet" ? "bullet" : blk.type === "number" ? "number" : "p");
        } else if (e.key === "Backspace" && !blk.text && page.blocks.length > 1) {
          e.preventDefault();
          deleteNoteBlock(blk.id);
        }
      },
    });
    inputEl.value = blk.text || "";

    const row = el(
      "div",
      {
        class: rowClasses,
        dataset: { type: blk.type || "p", blockId: blk.id },
      },
      prefixNode,
      inputEl,
      el(
        "button",
        {
          type: "button",
          class: "note-block-del-btn",
          title: "Delete block",
          onclick: () => deleteNoteBlock(blk.id),
        },
        "×",
      ),
    );

    container.append(row);
    requestAnimationFrame(() => {
      inputEl.style.height = "auto";
      inputEl.style.height = `${inputEl.scrollHeight}px`;
    });
  });
}

function renderNotesWorkspace() {
  renderNotesSidebar();
  renderNotesEditor();
}

function insertNoteBlockAfter(afterBlockId, type = "p") {
  const page = getActiveNote();
  if (!page) return;
  pushNotesUndoSnapshot(`Insert ${type} block`);
  const newBlock = {
    id: `NB_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    text: "",
    checked: false,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
  };
  const idx = page.blocks.findIndex((b) => b.id === afterBlockId);
  if (idx === -1) {
    page.blocks.push(newBlock);
  } else {
    page.blocks.splice(idx + 1, 0, newBlock);
  }
  state.activeNoteBlockId = newBlock.id;
  page.updatedAt = Date.now();
  saveNotes();
  renderNotesWorkspace();
  const focusTarget = document.querySelector(`[data-note-block-input="${CSS.escape(newBlock.id)}"]`);
  if (focusTarget) focusTarget.focus();
}

function deleteNoteBlock(blockId) {
  const page = getActiveNote();
  if (!page) return;
  pushNotesUndoSnapshot("Delete note block");
  page.blocks = page.blocks.filter((b) => b.id !== blockId);
  if (!page.blocks.length) {
    page.blocks.push({
      id: `NB_${Date.now()}`,
      type: "p",
      text: "",
      checked: false,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
    });
  }
  page.updatedAt = Date.now();
  saveNotes();
  renderNotesWorkspace();
}

function toTitleCase(str) {
  return String(str).replace(/\w\S*/g, (txt) => txt.charAt(0).toUpperCase() + txt.slice(1).toLowerCase());
}

function applyNoteToolbarCommand(cmd) {
  const page = getActiveNote();
  if (!page) return;

  if (cmd === "divider") {
    insertNoteBlockAfter(state.activeNoteBlockId || (page.blocks[page.blocks.length - 1] && page.blocks[page.blocks.length - 1].id), "divider");
    return;
  }

  let blk = page.blocks.find((b) => b.id === state.activeNoteBlockId);
  if (!blk) {
    blk = page.blocks[page.blocks.length - 1];
  }
  if (!blk) return;

  pushNotesUndoSnapshot(`Format note (${cmd})`);

  if (["h1", "h2", "h3", "p", "bullet", "number", "todo", "quote"].includes(cmd)) {
    blk.type = cmd;
  } else if (cmd === "bold") {
    blk.bold = !blk.bold;
  } else if (cmd === "italic") {
    blk.italic = !blk.italic;
  } else if (cmd === "underline") {
    blk.underline = !blk.underline;
  } else if (cmd === "strike") {
    blk.strike = !blk.strike;
  } else if (["uppercase", "lowercase", "titlecase"].includes(cmd)) {
    const inputEl = document.querySelector(`[data-note-block-input="${CSS.escape(blk.id)}"]`);
    const transformFn =
      cmd === "uppercase"
        ? (s) => s.toUpperCase()
        : cmd === "lowercase"
          ? (s) => s.toLowerCase()
          : toTitleCase;

    if (inputEl && inputEl.selectionStart !== inputEl.selectionEnd) {
      const start = inputEl.selectionStart;
      const end = inputEl.selectionEnd;
      const before = blk.text.slice(0, start);
      const selected = blk.text.slice(start, end);
      const after = blk.text.slice(end);
      blk.text = before + transformFn(selected) + after;
    } else {
      blk.text = transformFn(blk.text || "");
    }
  }

  page.updatedAt = Date.now();
  saveNotes();
  renderNotesWorkspace();
}

// =====================================================================
// PART 5.2: INTERACTIVE ANALYTICS & KPI EXPAND DETAILED BREAKDOWN MODAL
// =====================================================================

function closeKpiDetailModal() {
  const modal = $("#kpi-detail-modal-backdrop");
  if (modal) modal.hidden = true;
}

function openKpiDetailModal(metricKey) {
  const modal = $("#kpi-detail-modal-backdrop");
  if (!modal || !state.weekData) return;

  const days = buildDayItems(state.weekData);
  const titleEl = $("#kpi-detail-modal-title");
  const subEl = $("#kpi-detail-modal-subtitle");
  const summaryHost = clearNode($("#kpi-detail-summary-row"));
  const listHost = clearNode($("#kpi-detail-day-list"));
  const insightsHost = clearNode($("#kpi-detail-insights"));

  let totalScheduledHrs = 0;
  let totalFixedHrs = 0;
  let peakDay = null;
  let peakDayVal = -1;
  let peakWindowCounts = { Morning: 0, Afternoon: 0, Evening: 0 };

  const rowsData = days.map((d) => {
    let studyM = 0;
    let fixedM = 0;
    for (const it of d.items) {
      const startHr = Number(it.start_time.slice(11, 13)) || 9;
      if (startHr < 12) peakWindowCounts.Morning += it.duration_minutes;
      else if (startHr < 17) peakWindowCounts.Afternoon += it.duration_minutes;
      else peakWindowCounts.Evening += it.duration_minutes;

      if (it.kind === "scheduled") {
        if (!state.completedBlockIds.has(it.block_id)) {
          studyM += it.duration_minutes;
        }
      } else {
        fixedM += it.duration_minutes;
      }
    }
    const studyH = studyM / 60;
    const fixedH = fixedM / 60;
    const freeH = Math.max(0, DAILY_LIMIT_HOURS - studyH);
    const totalLoadH = studyH + fixedH;
    totalScheduledHrs += studyH;
    totalFixedHrs += fixedH;

    const metricVal =
      metricKey === "scheduled" ? studyH : metricKey === "free" ? freeH : totalLoadH;
    if (metricVal > peakDayVal) {
      peakDayVal = metricVal;
      peakDay = `${d.dayName} (${d.dateKey})`;
    }
    return { day: d, studyH, fixedH, freeH, totalLoadH, metricVal };
  });

  const topWindow = Object.entries(peakWindowCounts).sort((a, b) => b[1] - a[1])[0][0];
  const colorHex = metricKey === "scheduled" ? "#529CCA" : metricKey === "free" ? "#34D399" : "#F59E0B";

  if (metricKey === "scheduled") {
    titleEl.textContent = "Scheduled Study & Commitments — Detailed Breakdown";
    subEl.textContent = "Day-by-day planned hours, target progress, and peak study windows.";
  } else if (metricKey === "free") {
    titleEl.textContent = "Open Free Time — Detailed Capacity Breakdown";
    subEl.textContent = "Available study hours remaining before your 6.0h/day ergonomic limit.";
  } else {
    titleEl.textContent = "Busiest Day & Total Workload — Detailed Breakdown";
    subEl.textContent = "Combined scheduled sessions and fixed classes across each day of the week.";
  }

  const totalFreeHrs = Math.max(0, 7 * DAILY_LIMIT_HOURS - totalScheduledHrs);
  const summaryStats = [
    {
      label: metricKey === "scheduled" ? "Total Planned" : metricKey === "free" ? "Total Free Capacity" : "Total Combined Load",
      value:
        metricKey === "scheduled"
          ? `${totalScheduledHrs.toFixed(1)} hrs`
          : metricKey === "free"
            ? `${totalFreeHrs.toFixed(1)} hrs`
            : `${(totalScheduledHrs + totalFixedHrs).toFixed(1)} hrs`,
    },
    {
      label: metricKey === "free" ? "Most Open Day" : "Peak Day",
      value: peakDay ? `${peakDay.split(" ")[0]} (${peakDayVal.toFixed(1)}h)` : "None",
    },
    {
      label: "Peak Time Window",
      value: `${topWindow}`,
    },
  ];

  for (const st of summaryStats) {
    summaryHost.append(
      el(
        "div",
        { class: "kpi-detail-stat-box" },
        el("span", { class: "overview-label" }, st.label),
        el("strong", { class: "overview-value", style: "font-size: 15px;" }, st.value),
      ),
    );
  }

  const maxRowVal = Math.max(6.0, ...rowsData.map((r) => r.metricVal));
  for (const r of rowsData) {
    const pct = Math.min(100, Math.round((r.metricVal / maxRowVal) * 100));
    listHost.append(
      el(
        "div",
        { class: "kpi-detail-day-row" },
        el("span", { class: "alloc-label" }, `${r.day.dayName} · ${r.day.dateKey.slice(5)}`),
        el(
          "div",
          { class: "alloc-bar-track" },
          el("div", { class: "alloc-bar-fill", style: `width: ${pct}%; background: ${colorHex};` }),
        ),
        el("span", { class: "alloc-val" }, `${r.metricVal.toFixed(1)} hrs`),
      ),
    );
  }

  const insightText =
    metricKey === "scheduled"
      ? `Insight: You have ${totalScheduledHrs.toFixed(1)}h scheduled against your ${state.weeklyGoalHours.toFixed(1)}h weekly goal. Most activity is concentrated in the ${topWindow.toLowerCase()} window.`
      : metricKey === "free"
        ? `Insight: You have ${totalFreeHrs.toFixed(1)}h of open study capacity remaining this week. ${peakDay ? peakDay.split(" ")[0] : "Today"} has the most open headroom (${peakDayVal.toFixed(1)}h free).`
        : `Insight: ${peakDay || "This week"} carries the heaviest combined load (${peakDayVal.toFixed(1)}h total across classes and study). Consider spreading non-urgent sessions to lighter days.`;
  insightsHost.textContent = insightText;

  modal.hidden = false;
}

function openAnalyticsModal() {
  const modal = $("#analytics-modal-backdrop");
  if (!modal) return;
  renderAnalyticsCharts();
  modal.hidden = false;
}

function renderAnalyticsCharts() {
  if (!state.weekData) return;
  const days = buildDayItems(state.weekData);

  let totalStudyMins = 0;
  let totalFixedMins = 0;
  let busiestDayLabel = "None";
  let busiestTotalMins = 0;

  const catTotals = {
    study: 0,
    coding: 0,
    personal: 0,
    fixed: 0,
  };

  const dayStats = days.map((d) => {
    let studyM = 0;
    let fixedM = 0;
    for (const it of d.items) {
      if (it.kind === "scheduled") {
        if (!state.completedBlockIds.has(it.block_id)) {
          studyM += it.duration_minutes;
          catTotals[it.catInfo.key] = (catTotals[it.catInfo.key] || 0) + it.duration_minutes;
        }
      } else {
        fixedM += it.duration_minutes;
        catTotals.fixed += it.duration_minutes;
      }
    }
    totalStudyMins += studyM;
    totalFixedMins += fixedM;
    if (studyM + fixedM > busiestTotalMins) {
      busiestTotalMins = studyM + fixedM;
      busiestDayLabel = `${d.dayName} (${((studyM + fixedM) / 60).toFixed(1)}h)`;
    }
    const studyHrs = studyM / 60;
    const fixedHrs = fixedM / 60;
    const freeHrs = Math.max(0, DAILY_LIMIT_HOURS - studyHrs);
    return {
      dayName: d.dayName,
      studyHrs,
      fixedHrs,
      freeHrs,
      totalLoadHrs: studyHrs + fixedHrs,
    };
  });

  const studyHrsTotal = totalStudyMins / 60;
  const fixedHrsTotal = totalFixedMins / 60;
  const freeHrsTotal = Math.max(0, 7 * DAILY_LIMIT_HOURS - studyHrsTotal);

  $("#analytics-kpi-study").textContent = `${studyHrsTotal.toFixed(1)} hrs`;
  $("#analytics-kpi-fixed").textContent = `${fixedHrsTotal.toFixed(1)} hrs`;
  $("#analytics-kpi-free").textContent = `${freeHrsTotal.toFixed(1)} hrs`;
  $("#analytics-kpi-busiest").textContent = busiestDayLabel;

  // 1. SVG Weekly Workload Bar Chart (Mon - Sun)
  const barHost = clearNode($("#analytics-bar-chart-host"));
  if (barHost) {
    const svgW = 640;
    const svgH = 195;
    const chartBottom = 162;
    const chartTop = 22;
    const maxScaleHrs = Math.max(10, ...dayStats.map((s) => Math.max(s.studyHrs + s.fixedHrs, s.freeHrs) + 1));

    const svg = svgEl("svg", { viewBox: `0 0 ${svgW} ${svgH}`, class: "analytics-svg-chart" });

    // Horizontal reference lines
    for (let step = 0; step <= 3; step += 1) {
      const y = chartBottom - (step / 3) * (chartBottom - chartTop);
      const labelHrs = ((step / 3) * maxScaleHrs).toFixed(0);
      svg.append(
        svgEl("line", {
          x1: 36,
          y1: y,
          x2: svgW - 12,
          y2: y,
          stroke: "rgba(140,140,140,0.18)",
          "stroke-dasharray": "3 3",
        }),
        svgEl(
          "text",
          { x: 28, y: y + 4, "text-anchor": "end", fill: "currentColor", "font-size": "10", opacity: "0.6" },
          `${labelHrs}h`,
        ),
      );
    }

    const colWidth = (svgW - 48) / 7;
    dayStats.forEach((st, idx) => {
      const groupX = 44 + idx * colWidth;
      const toH = (hrs) => Math.max(2, (hrs / maxScaleHrs) * (chartBottom - chartTop));

      const studyH = toH(st.studyHrs);
      const fixedH = toH(st.fixedHrs);
      const freeH = toH(st.freeHrs);

      // Bar 1: Scheduled Study (Sapphire Blue)
      svg.append(
        svgEl("rect", {
          x: groupX + 4,
          y: chartBottom - studyH,
          width: 14,
          height: studyH,
          rx: 3,
          fill: "#529CCA",
        }),
      );
      // Bar 2: Fixed Classes (Amber)
      svg.append(
        svgEl("rect", {
          x: groupX + 20,
          y: chartBottom - fixedH,
          width: 14,
          height: fixedH,
          rx: 3,
          fill: "#D9822B",
        }),
      );
      // Bar 3: Free Capacity (Emerald Teal)
      svg.append(
        svgEl("rect", {
          x: groupX + 36,
          y: chartBottom - freeH,
          width: 14,
          height: freeH,
          rx: 3,
          fill: "#34D399",
          opacity: "0.75",
        }),
      );

      // Day label
      svg.append(
        svgEl(
          "text",
          {
            x: groupX + 27,
            y: chartBottom + 18,
            "text-anchor": "middle",
            fill: "currentColor",
            "font-size": "11",
            "font-weight": "600",
          },
          st.dayName,
        ),
      );
    });

    barHost.append(svg);
  }

  // 2. Time Allocation Breakdown Rows
  const allocHost = clearNode($("#analytics-allocation-host"));
  if (allocHost) {
    const totalPoolMins = Math.max(
      60,
      catTotals.study + catTotals.coding + catTotals.personal + catTotals.fixed + freeHrsTotal * 60,
    );
    const rows = [
      { label: "Study & Exam Prep", mins: catTotals.study, color: "#529CCA", dot: "dot-blue" },
      { label: "Coding Labs & Homework", mins: catTotals.coding, color: "#A371F7", dot: "dot-purple" },
      { label: "Personal Commitments", mins: catTotals.personal, color: "#34D399", dot: "dot-teal" },
      { label: "Fixed University Classes", mins: catTotals.fixed, color: "#D9822B", dot: "dot-amber" },
      { label: "Remaining Free Study Capacity", mins: freeHrsTotal * 60, color: "#6E6D6A", dot: "dot-teal" },
    ];

    for (const r of rows) {
      const hrs = r.mins / 60;
      const pct = Math.round((r.mins / totalPoolMins) * 100);
      allocHost.append(
        el(
          "div",
          { class: "alloc-row" },
          el("span", { class: "alloc-label" }, el("span", { class: `status-dot ${r.dot}` }), r.label),
          el(
            "div",
            { class: "alloc-bar-track" },
            el("div", { class: "alloc-bar-fill", style: `width: ${pct}%; background: ${r.color};` }),
          ),
          el("span", { class: "alloc-val" }, `${hrs.toFixed(1)}h (${pct}%)`),
        ),
      );
    }
  }
}

// =====================================================================
// SCHEDULE PROMPT, EXPORT .ICS, AND DELETE HANDLERS
// =====================================================================

async function submitScheduleRequest(text, draftId = null) {
  const clean = (text || "").trim();
  if (!clean) return;

  pushUndoSnapshot(`AI Schedule '${clean.slice(0, 22)}'`);
  appendChatMessage("user", clean);
  renderChatFeed(true);

  const btn = $("#schedule-btn");
  const spinner = $("#schedule-btn-spinner");
  const label = $("#schedule-btn-label");
  const skeleton = $("#skeleton-loader");
  btn.disabled = true;
  if (spinner) spinner.hidden = false;
  if (label) label.textContent = state.language === "vi" ? "Đang xếp lịch..." : "Scheduling...";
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
        language: state.language,
      }),
    });
    state.activeDraftId = resp.draft_id || null;
    state.activeProposalId = resp.proposal_id || null;
    renderContextualCallout(resp);
    await loadActiveScheduleView();
  } catch (err) {
    renderContextualCallout({
      status: "REJECTED",
      message: err.message,
    });
  } finally {
    skeleton.hidden = true;
    if (spinner) spinner.hidden = true;
    const dict = I18N_STRINGS[state.language] || I18N_STRINGS.en;
    if (label) label.textContent = dict.sendSchedule || "Send / Schedule";
    btn.disabled = false;
  }
}

function exportIcsFile() {
  const blocks = (state.weekData && state.weekData.blocks) || [];
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Academic Personal Productivity Assistant//V10 Workspace//EN",
  ];
  for (const b of blocks) {
    const dtStart = b.start_time.replace(/[-:]/g, "").slice(0, 15);
    const dtEnd = b.end_time.replace(/[-:]/g, "").slice(0, 15);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${b.block_id}@academic-productivity-assistant.local`,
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
  a.download = "academic_schedule.ics";
  a.click();
  URL.revokeObjectURL(url);
  showToast("Exported academic_schedule.ics", { detail: `${blocks.length} study session(s) exported` });
}

async function executeBlockDelete(deleteMode = "single") {
  const blk = state.selectedBlock;
  if (!blk || blk.kind !== "scheduled") return;
  const deletedCopy = { ...blk };
  closeBlockPopover();

  pushUndoSnapshot(`Delete '${deletedCopy.title}'`);
  try {
    const res = await fetchJson("/api/block/delete", {
      method: "POST",
      body: JSON.stringify({
        block_id: blk.block_id,
        task_id: blk.task_id,
        delete_mode: deleteMode,
        group_id: blk.group_id,
        series_id: blk.series_id,
        reference_now: effectiveReferenceNow(),
      }),
    });
    state.pinnedBlockIds.delete(blk.block_id);
    state.completedBlockIds.delete(blk.block_id);
    state.selectedBlock = null;
    await loadActiveScheduleView();
    showToast(res.message || `Deleted '${deletedCopy.title}' — Undo`, {
      detail: formatTimeRange(deletedCopy.start_time, deletedCopy.end_time),
      duration: 5000,
      action: {
        label: "Undo",
        onClick: () => {
          performUndo();
        },
      },
    });
  } catch (err) {
    showToast(err.message, { log: false });
  }
}

function handleDeleteButtonClick() {
  const blk = state.selectedBlock;
  if (!blk || blk.kind !== "scheduled") return;

  // If part of a sequential group or recurring series, prompt delete options
  if (blk.group_id || blk.series_id) {
    const promptBox = $("#popover-delete-prompt");
    const label = $("#popover-delete-prompt-label");
    const followBtn = $("#popover-del-following-btn");
    const allBtn = $("#popover-del-all-btn");
    promptBox.hidden = false;

    if (blk.series_id) {
      label.textContent = "Delete recurring task:";
      followBtn.hidden = false;
      allBtn.textContent = "All in series";
      allBtn.dataset.mode = "series_all";
    } else {
      label.textContent = "Delete sequential chain task:";
      followBtn.hidden = true;
      allBtn.textContent = "Delete entire sequence";
      allBtn.dataset.mode = "sequence";
    }
    return;
  }

  executeBlockDelete("single");
}

function switchWorkspaceMode(mode) {
  const validModes = ["calendar", "notes", "stats", "settings"];
  state.workspaceMode = validModes.includes(mode) ? mode : "calendar";

  $("#calendar-workspace-view").hidden = state.workspaceMode !== "calendar";
  $("#notes-workspace-view").hidden = state.workspaceMode !== "notes";
  if ($("#stats-workspace-view")) {
    $("#stats-workspace-view").hidden = state.workspaceMode !== "stats";
  }
  if ($("#settings-workspace-view")) {
    $("#settings-workspace-view").hidden = state.workspaceMode !== "settings";
  }

  document.querySelectorAll("[data-ws-mode]").forEach((btn) => {
    const active = btn.dataset.wsMode === state.workspaceMode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  syncUndoRedoButtons();

  if (state.workspaceMode === "notes") {
    renderNotesWorkspace();
  } else if (state.workspaceMode === "stats") {
    if (state.weekData) {
      updateOverviewAndGoals(buildDayItems(state.weekData));
    }
  } else if (state.workspaceMode === "calendar") {
    syncSegmentedSlider();
    renderTimetable();
  }
}

function switchCalendarViewMode(view) {
  const normalizedView = view === "week" ? "grid" : view;
  state.viewMode = normalizedView;
  closeMonthDayPopover();
  const switcher = $(".segmented-switcher");
  if (switcher) switcher.dataset.active = state.viewMode;
  document.querySelectorAll(".seg-tab").forEach((t) => {
    const active = t.dataset.view === state.viewMode;
    t.classList.toggle("is-active", active);
    t.setAttribute("aria-selected", String(active));
  });
  syncCalendarViewContainers();
  syncSegmentedSlider();
  if (state.viewMode === "month") {
    loadMonthSchedule();
  } else {
    renderTimetable();
  }
}

// =====================================================================
// INITIALIZE EVENT LISTENERS
// =====================================================================

async function initPlanner() {
  initTheme();
  initPreferences();
  loadChatFeed();
  renderChatFeed(false);
  loadTaskPool();
  renderTaskPool();
  loadNotifSettings();
  loadStoredNotifications();
  renderNotificationFeed();
  syncDesktopAlertsButton();
  renderPipFocusHud();
  syncUndoRedoButtons();
  loadNotes();

  updateLiveClock();
  setInterval(() => {
    updateLiveClock();
    checkUpcomingTaskReminders();
    if ($("#notif-popover") && !$("#notif-popover").hidden) {
      renderNotificationFeed();
    }
  }, 15000);

  document.querySelectorAll(".overview-card").forEach((card) => attachSpotlight(card));

  const todayIso = toLocalDateIso(new Date());
  const tomorrowIso = addDaysIso(todayIso, 1);
  if ($("#busy-date")) $("#busy-date").value = todayIso;
  if ($("#manual-deadline")) $("#manual-deadline").value = `${tomorrowIso}T21:00`;

  // Top Workspace Switcher ("Calendar" | "Notes" | "Stats" | "Settings")
  document.querySelectorAll("[data-ws-mode]").forEach((btn) => {
    btn.addEventListener("click", () => switchWorkspaceMode(btn.dataset.wsMode));
  });

  // Left Sidebar Toggle Buttons (Topbar + Inner Header Collapse Button)
  if ($("#sidebar-toggle-btn")) {
    $("#sidebar-toggle-btn").addEventListener("click", () => {
      toggleLeftSidebar();
    });
  }
  if ($("#sidebar-inner-collapse-btn")) {
    $("#sidebar-inner-collapse-btn").addEventListener("click", () => {
      applySidebarCollapsed(true, true);
    });
  }

  if ($("#open-stats-tab-btn")) {
    $("#open-stats-tab-btn").addEventListener("click", () => switchWorkspaceMode("stats"));
  }
  if ($("#stats-back-calendar-btn")) {
    $("#stats-back-calendar-btn").addEventListener("click", () => switchWorkspaceMode("calendar"));
  }
  if ($("#settings-back-calendar-btn")) {
    $("#settings-back-calendar-btn").addEventListener("click", () => switchWorkspaceMode("calendar"));
  }

  // Global Undo & Redo buttons
  if ($("#undo-btn")) {
    $("#undo-btn").addEventListener("click", performUndo);
  }
  if ($("#redo-btn")) {
    $("#redo-btn").addEventListener("click", performRedo);
  }

  // Smart Ctrl + Scroll Timetable Zoom over the Calendar container
  const calendarCanvas = $(".main-canvas");
  if (calendarCanvas) {
    calendarCanvas.addEventListener(
      "wheel",
      (e) => {
        if ((e.ctrlKey || e.metaKey) && state.workspaceMode === "calendar" && state.viewMode === "grid") {
          e.preventDefault();
          const step = e.deltaY < 0 ? 4 : -4;
          applyGridZoom(state.pxPerHour + step, false);
        }
      },
      { passive: false },
    );
  }

  // Settings Tab event listeners
  if ($("#settings-language-select")) {
    $("#settings-language-select").addEventListener("change", (e) => {
      applyLanguage(e.target.value, true);
    });
  }
  if ($("#settings-font-scale-select")) {
    $("#settings-font-scale-select").addEventListener("change", (e) => {
      applyFontScale(Number(e.target.value), true);
    });
  }
  if ($("#settings-theme-select")) {
    $("#settings-theme-select").addEventListener("change", (e) => {
      applyTheme(e.target.value, true);
    });
  }
  if ($("#settings-grid-zoom-select")) {
    $("#settings-grid-zoom-select").addEventListener("change", (e) => {
      applyGridZoom(Number(e.target.value), true);
    });
  }
  if ($("#settings-lead-time-select")) {
    $("#settings-lead-time-select").addEventListener("change", (e) => {
      state.notifSettings.leadMinutes = Number(e.target.value);
      if ($("#notif-lead-select")) $("#notif-lead-select").value = String(state.notifSettings.leadMinutes);
      saveNotifSettings();
      showToast(`Default reminder lead time set to ${state.notifSettings.leadMinutes}m`, { log: false });
    });
  }

  $("#theme-toggle-btn").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark", true);
  });

  // Analytics Modal controls
  const analyticsModal = $("#analytics-modal-backdrop");
  if ($("#analytics-open-btn")) {
    $("#analytics-open-btn").addEventListener("click", openAnalyticsModal);
  }
  if ($("#analytics-modal-close-btn")) {
    $("#analytics-modal-close-btn").addEventListener("click", () => {
      if (analyticsModal) analyticsModal.hidden = true;
    });
  }
  if ($("#analytics-close-footer-btn")) {
    $("#analytics-close-footer-btn").addEventListener("click", () => {
      if (analyticsModal) analyticsModal.hidden = true;
    });
  }
  if (analyticsModal) {
    analyticsModal.addEventListener("click", (e) => {
      if (e.target === analyticsModal) analyticsModal.hidden = true;
    });
  }

  // Weekly Goals explicit "Edit Target" button & inline form
  $("#goals-target-btn").addEventListener("click", () => {
    const form = $("#goals-target-form");
    if (!form) return;
    form.hidden = !form.hidden;
    if (!form.hidden && $("#goals-target-input")) {
      $("#goals-target-input").value = String(state.weeklyGoalHours);
      $("#goals-target-input").focus();
    }
  });
  if ($("#goals-target-cancel-btn")) {
    $("#goals-target-cancel-btn").addEventListener("click", () => {
      if ($("#goals-target-form")) $("#goals-target-form").hidden = true;
    });
  }
  if ($("#goals-target-form")) {
    $("#goals-target-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const rawVal = Number(($("#goals-target-input") && $("#goals-target-input").value) || 15);
      state.weeklyGoalHours = Math.max(2.0, Math.min(42.0, rawVal));
      $("#goals-target-form").hidden = true;
      if (state.weekData) {
        updateOverviewAndGoals(buildDayItems(state.weekData));
      }
      showToast(`Weekly focus target set to ${state.weeklyGoalHours.toFixed(1)}h`, { log: false });
    });
  }

  // Task Pool "+ Add" form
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
    pushUndoSnapshot(`Add '${title}' to Task Pool`);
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
    showToast(`Added '${title}' to Task Pool`, { detail: "Drag onto any calendar day or time slot" });
  });

  // Quick-Create Popover form (POST /api/block/create)
  $("#qc-close-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    closeQuickCreatePopover();
  });
  $("#qc-cancel-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    closeQuickCreatePopover();
  });
  $("#quick-create-popover").addEventListener("click", (e) => {
    e.stopPropagation();
  });
  $("#quick-create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    let title = $("#qc-title").value.trim();
    if (!title) {
      $("#qc-title").focus();
      return;
    }
    const cat = ($("#qc-category") && $("#qc-category").value) || "study";
    if (cat === "coding" && !/\b(lab|code|coding|oop|dsa|python|java|homework|assignment|thực hành|lập trình)\b/i.test(title)) {
      title = `${title} (Lab)`;
    } else if (cat === "personal" && !/\b(personal|appointment|workout|exercise|grocery|errand|beach|đi chợ)\b/i.test(title)) {
      title = `${title} (Personal)`;
    }
    const dateIso = $("#qc-date").value || toLocalDateIso(new Date());
    const startHHMM = $("#qc-start").value || "09:00";
    const durMins = Number($("#qc-duration").value || 60);
    const imp = Number($("#qc-importance").value || 3);
    const recurRule = $("#qc-recurrence").value || "NONE";
    const recurCount = Number(($("#qc-recurrence-count") && $("#qc-recurrence-count").value) || 4);

    closeQuickCreatePopover();
    pushUndoSnapshot(`Create '${title}'`);
    try {
      const resp = await fetchJson("/api/block/create", {
        method: "POST",
        body: JSON.stringify({
          title,
          date: dateIso,
          start_time: startHHMM,
          duration_minutes: durMins,
          importance: imp,
          recurrence_rule: recurRule,
          recurrence_count: recurCount,
          allow_overlap: true,
          reference_now: effectiveReferenceNow(),
        }),
      });
      await loadActiveScheduleView();
      showToast(resp.message || `Created '${title}' on ${dateIso} at ${startHHMM}`);
    } catch (err) {
      showToast(err.message, { log: false });
    }
  });

  // Category visibility filters
  document.querySelectorAll("[data-feed-filter]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const key = cb.dataset.feedFilter;
      state.feedVisibility[key] = cb.checked;
      renderTimetable();
    });
  });

  // Notification Bell & configurable reminder settings
  $("#notif-bell-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    closeBlockPopover(true);
    closeQuickCreatePopover();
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

  $("#notif-lead-select").addEventListener("change", (e) => {
    state.notifSettings.leadMinutes = Number(e.target.value);
    if ($("#settings-lead-time-select")) $("#settings-lead-time-select").value = String(state.notifSettings.leadMinutes);
    saveNotifSettings();
  });
  $("#notif-scope-select").addEventListener("change", (e) => {
    state.notifSettings.scope = e.target.value;
    saveNotifSettings();
  });
  $("#notif-sound-checkbox").addEventListener("change", (e) => {
    state.notifSettings.soundEnabled = e.target.checked;
    saveNotifSettings();
  });

  $("#desktop-alerts-toggle").addEventListener("click", toggleDesktopAlerts);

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
    const lead = state.notifSettings.leadMinutes;
    const label = lead === 0 ? "Starting now" : `Starts in ${lead} mins`;
    const sample = state.upNextBlock || {
      block_id: "DEMO_REMINDER",
      title: "Calculus Midterm Prep",
      start_time: `${toLocalDateIso(new Date())}T19:00:00`,
      end_time: `${toLocalDateIso(new Date())}T20:30:00`,
      duration_minutes: 90,
    };
    triggerReminderBanner(sample, label, true);
  });

  // Picture-in-Picture Focus Mode controls
  if ($("#pip-pause-btn")) {
    $("#pip-pause-btn").addEventListener("click", togglePauseFocusMode);
  }
  if ($("#pip-disable-btn")) {
    $("#pip-disable-btn").addEventListener("click", disableFocusMode);
  }

  // AI Chat Form controls
  $("#schedule-btn").addEventListener("click", (e) => {
    triggerButtonRipple($("#schedule-btn"), e);
  });

  $("#nl-input").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      const val = $("#nl-input").value;
      $("#nl-input").value = "";
      triggerButtonRipple($("#schedule-btn"), null);
      submitScheduleRequest(val, null);
    }
  });

  $("#schedule-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = $("#nl-input").value;
    $("#nl-input").value = "";
    submitScheduleRequest(val, null);
  });

  $("#clear-input-btn").addEventListener("click", () => {
    $("#nl-input").value = "";
    $("#nl-input").focus();
  });

  // Contextual Callout actions
  $("#action-dismiss-btn").addEventListener("click", cancelPendingClarification);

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
    await loadActiveScheduleView();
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
        await loadActiveScheduleView();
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
    await loadActiveScheduleView();
  });

  // Popover close & outside click
  $("#popover-close-btn").addEventListener("click", () => closeBlockPopover());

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

  document.addEventListener("click", (e) => {
    if (e.target.closest("#calendar-context-menu")) return;

    const pop = $("#block-popover");
    if (pop && !pop.hidden) {
      if (!pop.contains(e.target) && (!activeAnchorCardEl || !activeAnchorCardEl.contains(e.target))) {
        closeBlockPopover();
      }
    }
    const qcPop = $("#quick-create-popover");
    if (qcPop && !qcPop.hidden) {
      if (Date.now() - quickCreateOpenedAt >= 120) {
        if (!qcPop.contains(e.target) && (!activeQuickCreateAnchor || !activeQuickCreateAnchor.contains(e.target))) {
          closeQuickCreatePopover();
        }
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

  // Task Popover Quick Edit + Recurrence Scope
  $("#popover-edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const blk = state.selectedBlock;
    if (!blk || blk.kind !== "scheduled") return;
    const newTitle = $("#popover-edit-title").value.trim();
    const newStart = $("#popover-edit-start").value || blk.start_time.slice(11, 16);
    const newDuration = Number($("#popover-edit-duration").value || blk.duration_minutes);
    const newRecur = $("#popover-edit-recurrence").value || "NONE";
    const scope = $("#popover-edit-scope").value || "this";
    if (!newTitle) return;
    pushUndoSnapshot(`Edit '${blk.title}'`);
    try {
      const res = await fetchJson("/api/block/update", {
        method: "POST",
        body: JSON.stringify({
          block_id: blk.block_id,
          task_id: blk.task_id,
          title: newTitle,
          date: blk.start_time.slice(0, 10),
          start_time: newStart,
          duration_minutes: newDuration,
          recurrence_rule: newRecur,
          scope,
          ripple_group: true,
          allow_overlap: true,
          reference_now: effectiveReferenceNow(),
        }),
      });
      closeBlockPopover();
      await loadActiveScheduleView();
      showToast(res.message || `Updated '${newTitle}'`, { detail: `${newStart} (${newDuration} mins)` });
    } catch (err) {
      showToast(err.message, { log: false });
    }
  });

  // Sequential Task Grouping Link / Unlink buttons
  $("#popover-link-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    const targetId = $("#popover-link-target").value;
    if (!blk || !targetId) return;
    pushUndoSnapshot(`Link '${blk.title}'`);
    try {
      const res = await fetchJson("/api/block/group", {
        method: "POST",
        body: JSON.stringify({
          action: "link",
          block_ids: [blk.block_id, targetId],
          group_id: blk.group_id || null,
          reference_now: effectiveReferenceNow(),
        }),
      });
      closeBlockPopover();
      await loadActiveScheduleView();
      showToast(res.message || "Linked tasks into sequence");
    } catch (err) {
      showToast(err.message, { log: false });
    }
  });

  $("#popover-unlink-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk) return;
    pushUndoSnapshot(`Unlink '${blk.title}'`);
    try {
      await fetchJson("/api/block/group", {
        method: "POST",
        body: JSON.stringify({
          action: "unlink",
          block_ids: [blk.block_id],
          reference_now: effectiveReferenceNow(),
        }),
      });
      closeBlockPopover();
      await loadActiveScheduleView();
      showToast(`Unlinked '${blk.title}' from sequence`);
    } catch (err) {
      showToast(err.message, { log: false });
    }
  });

  // Popover Focus Mode, Pin, Complete, Delete & Sequence/Series Delete Prompts
  if ($("#popover-focus-btn")) {
    $("#popover-focus-btn").addEventListener("click", () => {
      const blk = state.selectedBlock;
      if (!blk || blk.kind !== "scheduled") return;
      closeBlockPopover();
      if (state.focusMode.active && state.focusMode.blockId === blk.block_id) {
        disableFocusMode();
      } else {
        enableFocusMode(blk);
      }
    });
  }

  $("#popover-pin-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk || blk.kind !== "scheduled") return;
    closeBlockPopover();
    pushUndoSnapshot(`Pin '${blk.title}'`);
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
    await loadActiveScheduleView();
    showToast(`Pinned '${blk.title}'`, { detail: formatTimeRange(blk.start_time, blk.end_time) });
  });

  $("#popover-complete-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk || blk.kind !== "scheduled") return;
    closeBlockPopover();
    pushUndoSnapshot(`Complete '${blk.title}'`);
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

  $("#popover-delete-btn").addEventListener("click", handleDeleteButtonClick);
  $("#popover-del-single-btn").addEventListener("click", () => executeBlockDelete("single"));
  $("#popover-del-following-btn").addEventListener("click", () => executeBlockDelete("series_following"));
  $("#popover-del-all-btn").addEventListener("click", (e) => {
    const mode = e.currentTarget.dataset.mode || "sequence";
    executeBlockDelete(mode);
  });

  if ($("#popover-study-after-fixed-btn")) {
    $("#popover-study-after-fixed-btn").addEventListener("click", () => {
      const item = state.selectedBlock;
      if (!item || item.kind !== "fixed") return;
      closeBlockPopover();
      openQuickCreatePopover({
        dateIso: item.end_time.slice(0, 10),
        startHHMM: item.end_time.slice(11, 16),
      });
    });
  }

  $("#popover-hide-fixed-btn").addEventListener("click", async () => {
    const item = state.selectedBlock;
    if (!item || item.kind !== "fixed") return;
    closeBlockPopover();
    pushUndoSnapshot(`Skip '${item.title}'`);
    await fetchJson("/api/fixed-slot/toggle", {
      method: "POST",
      body: JSON.stringify({
        event_id: item.event_id || "",
        start_time: item.start_time,
        title: item.title,
      }),
    });
    state.hiddenFixedCount += 1;
    await loadActiveScheduleView();
    showToast(`Removed '${item.title}' for this week`, { detail: formatTimeRange(item.start_time, item.end_time) });
  });

  $("#clear-completed-btn").addEventListener("click", async () => {
    pushUndoSnapshot("Clear completed tasks");
    await fetchJson("/api/tasks/clear-completed", { method: "POST" });
    state.completedBlockIds.clear();
    await loadActiveScheduleView();
    showToast("Cleared completed tasks");
  });

  $("#restore-fixed-btn").addEventListener("click", async () => {
    pushUndoSnapshot("Restore fixed routine slots");
    await fetchJson("/api/fixed-slot/restore", { method: "POST" });
    state.hiddenFixedCount = 0;
    await loadActiveScheduleView();
    showToast("Restored default routine & class slots");
  });

  // Block Busy Time modal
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
    const title = $("#busy-title").value.trim() || "Busy Time";
    const date = $("#busy-date").value || toLocalDateIso(new Date());
    const startTime = $("#busy-start").value || "14:00";
    const endTime = $("#busy-end").value || "16:00";
    busyModal.hidden = true;
    pushUndoSnapshot(`Block '${title}'`);
    try {
      await fetchJson("/api/busy", {
        method: "POST",
        body: JSON.stringify({
          title,
          label: title,
          date,
          day: date,
          start_time: startTime,
          end_time: endTime,
          reference_now: effectiveReferenceNow(),
        }),
      });
      await loadActiveScheduleView();
      showToast(`Blocked '${title}'`, { detail: `${date} · ${startTime}–${endTime}` });
    } catch (err) {
      showToast(err.message, { log: false });
    }
  });

  // Notes Workspace event listeners
  $("#note-new-page-btn").addEventListener("click", () => {
    pushNotesUndoSnapshot("Create note page");
    const newPage = {
      id: `NOTE_${Date.now()}`,
      title: "Untitled Study Page",
      updatedAt: Date.now(),
      blocks: [
        {
          id: `NB_${Date.now()}_1`,
          type: "h1",
          text: "Lecture & Study Notes",
          bold: false,
          italic: false,
          underline: false,
          strike: false,
        },
        {
          id: `NB_${Date.now()}_2`,
          type: "p",
          text: "",
          bold: false,
          italic: false,
          underline: false,
          strike: false,
        },
      ],
    };
    state.notes.unshift(newPage);
    state.activeNoteId = newPage.id;
    state.activeNoteBlockId = newPage.blocks[1].id;
    saveNotes();
    renderNotesWorkspace();
    $("#note-title-input").focus();
  });

  $("#note-search-input").addEventListener("input", (e) => {
    state.noteSearchQuery = e.target.value;
    renderNotesSidebar();
  });

  $("#note-title-input").addEventListener("input", (e) => {
    const page = getActiveNote();
    if (!page) return;
    pushNotesUndoSnapshot("Edit note title", 1200);
    page.title = e.target.value;
    page.updatedAt = Date.now();
    saveNotes();
    renderNotesSidebar();
  });

  $("#note-delete-page-btn").addEventListener("click", () => {
    if (state.notes.length <= 1) {
      showToast("At least one note page is kept in your workspace", { log: false });
      return;
    }
    pushNotesUndoSnapshot("Delete note page");
    const page = getActiveNote();
    state.notes = state.notes.filter((n) => n.id !== state.activeNoteId);
    state.activeNoteId = state.notes[0].id;
    saveNotes();
    renderNotesWorkspace();
    showToast(`Deleted note page '${(page && page.title) || "Untitled"}'`);
  });

  // KPI Card Expand Detail Buttons (⤢)
  document.querySelectorAll("[data-kpi-expand]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openKpiDetailModal(btn.dataset.kpiExpand);
    });
  });
  if ($("#kpi-detail-close-btn")) {
    $("#kpi-detail-close-btn").addEventListener("click", closeKpiDetailModal);
  }
  if ($("#kpi-detail-done-btn")) {
    $("#kpi-detail-done-btn").addEventListener("click", closeKpiDetailModal);
  }
  if ($("#kpi-detail-modal-backdrop")) {
    $("#kpi-detail-modal-backdrop").addEventListener("click", (e) => {
      if (e.target === $("#kpi-detail-modal-backdrop")) closeKpiDetailModal();
    });
  }

  $("#note-append-block-btn").addEventListener("click", () => {
    const page = getActiveNote();
    const lastId = page && page.blocks.length ? page.blocks[page.blocks.length - 1].id : null;
    insertNoteBlockAfter(lastId, "p");
  });

  $("#note-append-todo-btn").addEventListener("click", () => {
    const page = getActiveNote();
    const lastId = page && page.blocks.length ? page.blocks[page.blocks.length - 1].id : null;
    insertNoteBlockAfter(lastId, "todo");
  });

  document.querySelectorAll("[data-note-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyNoteToolbarCommand(btn.dataset.noteCmd);
    });
  });

  // Global keyboard shortcuts (Ctrl+\ Sidebar Toggle, Ctrl+Z Undo, Ctrl+Y / Ctrl+Shift+Z Redo, Escape, and W / M / A view switchers)
  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "\\" || e.code === "Backslash")) {
      e.preventDefault();
      toggleLeftSidebar();
      return;
    }

    if (!inInput && (e.ctrlKey || e.metaKey) && !e.altKey) {
      if ((e.key === "z" || e.key === "Z") && !e.shiftKey) {
        e.preventDefault();
        performUndo();
        return;
      }
      if (e.key === "y" || e.key === "Y" || ((e.key === "z" || e.key === "Z") && e.shiftKey)) {
        e.preventDefault();
        performRedo();
        return;
      }
    }

    if (e.key === "Escape") {
      if (busyModal) busyModal.hidden = true;
      if (analyticsModal) analyticsModal.hidden = true;
      closeKpiDetailModal();
      closeBlockPopover();
      closeQuickCreatePopover();
      closeContextMenu();
      closeMonthDayPopover();
      const notifPop = $("#notif-popover");
      if (notifPop) notifPop.hidden = true;
      return;
    }

    if (!inInput && !e.ctrlKey && !e.metaKey && !e.altKey && state.workspaceMode === "calendar") {
      if (e.key === "w" || e.key === "W") {
        e.preventDefault();
        switchCalendarViewMode("grid");
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        switchCalendarViewMode("month");
      } else if (e.key === "a" || e.key === "A") {
        e.preventDefault();
        switchCalendarViewMode("agenda");
      }
    }
  });

  // 3-Way Segmented View Switcher ("Week" | "Month" | "Agenda")
  document.querySelectorAll(".seg-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      switchCalendarViewMode(tab.dataset.view);
    });
  });

  // Week / Month navigation
  $("#prev-week-btn").addEventListener("click", () => {
    if (state.viewMode === "month") {
      let { year, month } = state.monthYear;
      month -= 1;
      if (month < 1) {
        month = 12;
        year -= 1;
      }
      state.monthYear = { year, month };
      loadMonthSchedule();
    } else {
      state.weekStart = addDaysIso(state.weekStart, -7);
      loadWeekSchedule();
    }
  });

  $("#next-week-btn").addEventListener("click", () => {
    if (state.viewMode === "month") {
      let { year, month } = state.monthYear;
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      state.monthYear = { year, month };
      loadMonthSchedule();
    } else {
      state.weekStart = addDaysIso(state.weekStart, 7);
      loadWeekSchedule();
    }
  });

  $("#today-week-btn").addEventListener("click", () => {
    const today = new Date();
    state.weekStart = getCurrentWeekMondayIso(today);
    state.monthYear = { year: today.getFullYear(), month: today.getMonth() + 1 };
    loadActiveScheduleView();
  });

  $("#export-ics-btn").addEventListener("click", exportIcsFile);

  // Context menu actions and keyboard dismissal
  const contextMenuEl = $("#calendar-context-menu");
  if (contextMenuEl) {
    contextMenuEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = e.target.closest(".ctx-item");
      if (btn && btn.dataset.action) {
        handleContextMenuAction(btn.dataset.action);
      }
    });
  }

  // Dismiss context menu on outside click, window scroll or Escape
  window.addEventListener("click", (e) => {
    if (!e.target.closest("#calendar-context-menu")) {
      closeContextMenu();
    }
    if (!e.target.closest("#month-day-overflow-popover") && !e.target.closest(".month-more-btn")) {
      closeMonthDayPopover();
    }
  });

  window.addEventListener("scroll", () => closeContextMenu(), true);

  window.addEventListener("keydown", (e) => {
    const menu = $("#calendar-context-menu");
    if (!menu || menu.hidden) return;

    if (e.key === "Escape") {
      closeContextMenu();
      return;
    }

    const items = Array.from(menu.querySelectorAll(".ctx-group:not([hidden]) .ctx-item:not([hidden])"));
    if (!items.length) return;

    const currentIdx = items.findIndex((it) => it.classList.contains("is-selected"));

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = currentIdx < items.length - 1 ? currentIdx + 1 : 0;
      items.forEach((it, idx) => it.classList.toggle("is-selected", idx === nextIdx));
      items[nextIdx].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = currentIdx > 0 ? currentIdx - 1 : items.length - 1;
      items.forEach((it, idx) => it.classList.toggle("is-selected", idx === prevIdx));
      items[prevIdx].focus();
    } else if (e.key === "Enter") {
      if (currentIdx >= 0) {
        e.preventDefault();
        items[currentIdx].click();
      }
    }
  });

  syncSegmentedSlider();
  await loadWeekSchedule();
}

initPlanner();
