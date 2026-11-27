/**
 * Smart Study Planner — V7 Notion Light/Dark Workspace + Fluid Motion & Micro-Interactions
 *
 * V7 Motion & Visual Polish:
 *   - Spring physics (--ease-spring, --ease-smooth, --ease-exit)
 *   - Cursor-tracking rAF spotlight glow across Overview metric cards, 7-Day Board columns, and task cards
 *   - Diagonal wave entrance choreography (column delay + 35ms card stagger)
 *   - Living "Current Time" horizontal indicator line with pulsing dot in Today's column
 *   - Tactile card interactions: hover chevron hint, pin spring bounce + flash, SVG check draw, collapse-on-delete
 *   - Measured sliding pill switcher, button ripple wave + spinner, chip populate pulse, 450ms number roll-ups
 *   - Stacked spring toasts with animated SVG check icon and shrinking 3s progress bar
 *   - Smart viewport-aware auto-flip & clamped popover with spring entrance/exit transitions
 */

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAILY_LIMIT_HOURS = 6.0;
const THEME_STORAGE_KEY = "notion_planner_theme";
const SVG_NS = "http://www.w3.org/2000/svg";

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
  viewMode: "agenda", // "agenda" | "grid"
  theme: "light",
  activeDraftId: null,
  activeProposalId: null,
  selectedBlock: null,
  justPinnedBlockId: null,
  pinnedBlockIds: new Set(),
  completedBlockIds: new Set(),
  hiddenFixedCount: 0,
  weekData: null,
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

function priorityInfo(importance) {
  const imp = Number(importance || 3);
  if (imp >= 4) return { label: "High", cls: "priority-tag tag-high" };
  if (imp === 3) return { label: "Medium", cls: "priority-tag tag-medium" };
  return { label: "Low", cls: "priority-tag tag-low" };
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
  const nextTheme = theme === "dark" ? "dark" : "light";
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
  if (!saved && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    saved = "dark";
  }
  applyTheme(saved || "light", false);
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

// ---------------- Stacked Spring Toasts with Animated SVG Check & 3s Progress Bar ----------------
function showToast(message) {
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

// ---------------- Contextual Callout (Never toasts "Schedule updated" on non-OK status) ----------------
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
    showToast(resp.committed ? "Schedule updated" : (resp.message || "Schedule updated"));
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

// ---------------- 450ms Smooth Number Roll-Up on Weekly Overview Cards ----------------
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

function updateOverviewStrip(days) {
  let totalScheduledMins = 0;
  let busiestDayName = null;
  let busiestDayMins = 0;
  let hasCompletedBlocks = false;

  for (const day of days) {
    let dayMins = 0;
    for (const item of day.items) {
      if (item.kind === "scheduled") {
        if (state.completedBlockIds.has(item.block_id)) {
          hasCompletedBlocks = true;
        } else {
          totalScheduledMins += item.duration_minutes;
          dayMins += item.duration_minutes;
        }
      }
    }
    if (dayMins > busiestDayMins) {
      busiestDayMins = dayMins;
      busiestDayName = day.dayName;
    }
  }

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
    bucket.items.push({
      kind: "fixed",
      event_id: slot.event_id,
      start_time: slot.start_time,
      end_time: slot.end_time,
      title: slot.title,
      category: slot.category,
      duration_minutes: Math.max(15, Math.round((new Date(slot.end_time) - new Date(slot.start_time)) / 60000)),
    });
  }

  for (const busy of weekData.busy_slots || []) {
    const bucket = byDate.get(busy.start_time.slice(0, 10));
    if (!bucket) continue;
    bucket.items.push({
      kind: "fixed",
      event_id: busy.event_id,
      start_time: busy.start_time,
      end_time: busy.end_time,
      title: busy.title || "Busy Commitment",
      category: "busy",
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
    bucket.items.push({
      kind: "scheduled",
      block_id: blk.block_id,
      task_id: blk.task_id,
      start_time: blk.start_time,
      end_time: blk.end_time,
      title: blk.title,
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
  updateOverviewStrip(days);

  const weekEnd = addDaysIso(state.weekData.week_start, 6);
  $("#week-range-label").textContent = `${state.weekData.week_start} – ${weekEnd}`;
  const nowHHMM = currentClockHHMM();

  // 1. Agenda List View (Diagonal Wave Entrance: group delay + 35ms card stagger)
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
              isScheduled ? "card-study-block" : "card-fixed-slot",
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

  // 2. 7-Day Board View (Diagonal Wave + Cursor Spotlight + Living Current-Time Line in Today's Column)
  const gridEl = clearNode($("#grid-view"));
  days.forEach((day, colIdx) => {
    const dayDateLabel = day.dateKey.slice(5);
    const col = el(
      "div",
      {
        class: `board-column spotlight-surface${day.isToday ? " is-today" : ""}`,
        style: `animation-delay: ${colIdx * 35}ms`,
      },
      el(
        "div",
        { class: "board-col-header" },
        el("span", {}, day.isToday ? `${day.dayName} · Today` : day.dayName),
        el("span", { class: day.isToday ? "today-date-badge" : "" }, dayDateLabel),
      ),
    );
    attachSpotlight(col);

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
      const delayMs = colIdx * 35 + cardIdx * 35;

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
            isScheduled ? "card-study-block" : "card-fixed-slot",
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
        el("div", { class: "board-card-top" }, topRowChildren),
        el("span", { class: "card-title-text" }, titleChildren),
      );
      attachSpotlight(cardNode);
      col.append(cardNode);
    });

    if (day.isToday && !insertedLivingLine) {
      col.append(createLivingTimeIndicator());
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
      `SUMMARY:${b.title}`,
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
  showToast("Exported study_schedule.ics");
}

// ---------------- Delete Currently Selected Scheduled Block with Smooth Collapse Animation ----------------
async function deleteSelectedBlock() {
  const blk = state.selectedBlock;
  if (!blk || blk.kind !== "scheduled") return;
  closeBlockPopover();

  // Animate matching DOM cards collapsing out before removing from DOM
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
    showToast("Task deleted");
  } catch (err) {
    showToast(err.message);
  }
}

// ---------------- Initialize Event Listeners ----------------
async function initPlanner() {
  initTheme();
  updateLiveClock();
  setInterval(updateLiveClock, 15000);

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

  $("#schedule-btn").addEventListener("click", (e) => {
    triggerButtonRipple($("#schedule-btn"), e);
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
        void box.offsetWidth; // trigger reflow to restart pulse animation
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
  });

  window.addEventListener(
    "scroll",
    (e) => {
      const pop = $("#block-popover");
      if (!pop || pop.hidden) return;
      if (e.target === pop || pop.contains(e.target)) return;
      if (activeAnchorCardEl && document.body.contains(activeAnchorCardEl)) {
        positionBlockPopover(pop, activeAnchorCardEl);
      } else {
        closeBlockPopover(true);
      }
    },
    { passive: true, capture: true },
  );

  document.addEventListener("click", (e) => {
    const pop = $("#block-popover");
    if (!pop || pop.hidden) return;
    if (!pop.contains(e.target) && (!activeAnchorCardEl || !activeAnchorCardEl.contains(e.target))) {
      closeBlockPopover();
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
      showToast("Task updated");
    } catch (err) {
      showToast(err.message);
    }
  });

  // Popover Pin (with spring bounce + flash), Complete (with SVG check draw), Delete & Fixed-Slot Hide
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
    showToast("Time slot pinned");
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
    showToast("Task completed — capacity freed");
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
    showToast(`Removed '${item.title}' for this week`);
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
    showToast("Restored default slots");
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
    showToast("Schedule updated");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      busyModal.hidden = true;
      closeBlockPopover();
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
