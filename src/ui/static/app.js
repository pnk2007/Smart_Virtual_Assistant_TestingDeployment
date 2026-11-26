/**
 * Smart Study Planner — V4 Notion Consumer Product Frontend
 *
 * Pure end-user productivity features:
 *   - Safe DOM creation (textContent only, zero innerHTML)
 *   - 3-Card Weekly Study Overview Strip (Scheduled Study, Open Free Time, Busiest Day)
 *   - 35ms Staggered Card Cascade & Tactile Card Lift
 *   - Shimmer Skeleton Loader while POST /api/schedule runs
 *   - Sliding Segmented View Switcher (Agenda List vs. 7-Day Board)
 *   - Click-to-Pin (POST /api/block/pin) & Mark-Completed (POST /api/block/complete) Block Popover
 *   - "+ Block Busy Time" Quick Modal (POST /api/disrupt)
 *   - Floating Bottom-Right Toast Stack ("Schedule updated", "Time slot pinned", "Task completed", "Exported study_schedule.ics")
 */

const DEMO_REFERENCE_NOW = "2026-10-26T08:00:00"; // Monday 26 Oct 2026 08:00
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAILY_LIMIT_HOURS = 6.0;

const state = {
  referenceNow: DEMO_REFERENCE_NOW,
  weekStart: "2026-10-26",
  viewMode: "agenda", // "agenda" | "grid"
  activeDraftId: null,
  activeProposalId: null,
  selectedBlock: null,
  pinnedBlockIds: new Set(),
  completedBlockIds: new Set(),
  weekData: null,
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
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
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

// ---------------- PART 2.5: Floating Toast Notification Stack ----------------
function showToast(message) {
  const stack = $("#toast-stack");
  if (!stack) return;
  const toast = el("div", { class: "notion-toast" }, message);
  stack.append(toast);
  setTimeout(() => {
    toast.remove();
  }, 3000);
}

// ---------------- Contextual Callout (Appears only when user input is needed) ----------------
function hideContextualCallout() {
  $("#contextual-action-card").hidden = true;
  $("#panel-clarify").hidden = true;
  $("#panel-approval").hidden = true;
  $("#panel-overload").hidden = true;
  $("#panel-manual").hidden = true;
}

function renderContextualCallout(resp) {
  const status = resp.status;
  if (status === "OK" || status === "QUERY_RESULT") {
    hideContextualCallout();
    showToast("Schedule updated");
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
    badge.textContent = "Notice";
    title.textContent = "Could not schedule request";
  }
}

// ---------------- PART 3.1: Weekly Study Overview Strip (3 Notion Metric Cards) ----------------
function updateOverviewStrip(days) {
  let totalScheduledMins = 0;
  let busiestDayLabel = "None yet";
  let busiestDayMins = 0;

  for (const day of days) {
    let dayMins = 0;
    for (const item of day.items) {
      if (item.kind === "scheduled" && !state.completedBlockIds.has(item.block_id)) {
        totalScheduledMins += item.duration_minutes;
        dayMins += item.duration_minutes;
      }
    }
    if (dayMins > busiestDayMins) {
      busiestDayMins = dayMins;
      busiestDayLabel = `${day.dayName} (${(dayMins / 60).toFixed(1)} hrs)`;
    }
  }

  const scheduledHours = totalScheduledMins / 60;
  const maxWeekHours = 7 * DAILY_LIMIT_HOURS;
  const openFreeHours = Math.max(0, maxWeekHours - scheduledHours);

  $("#metric-scheduled-study").textContent = `${scheduledHours.toFixed(1)} hrs`;
  $("#metric-open-free").textContent = `${openFreeHours.toFixed(1)} hrs`;
  $("#metric-busiest-day").textContent = busiestDayLabel;
}

// ---------------- Timetable Data & Rendering ----------------
function buildDayItems(weekData) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const dateKey = addDaysIso(weekData.week_start, i);
    return { index: i, dayName: DAY_NAMES[i], dateKey, items: [] };
  });
  const byDate = new Map(days.map((d) => [d.dateKey, d]));
  const tasksById = new Map((weekData.tasks || []).map((t) => [t.task_id, t]));

  for (const slot of weekData.fixed_slots || []) {
    if (slot.category === "sleep") continue;
    const bucket = byDate.get(slot.start_time.slice(0, 10));
    if (!bucket) continue;
    bucket.items.push({
      kind: "fixed",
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

// ---------------- PART 3.2: Click-to-Pin & Mark-Done Block Popover ----------------
function openBlockPopover(item, event) {
  state.selectedBlock = item;
  const pop = $("#block-popover");
  $("#popover-time").textContent = formatTimeRange(item.start_time, item.end_time);
  $("#popover-title").textContent = item.title;
  $("#popover-duration").textContent = `${item.duration_minutes} mins`;
  $("#popover-deadline").textContent = formatFriendlyDeadline(item.task && item.task.deadline);

  const pInfo = priorityInfo(item.task && item.task.importance);
  const pEl = $("#popover-priority");
  pEl.className = pInfo.cls;
  pEl.textContent = pInfo.label;

  pop.hidden = false;
  const rect = event.currentTarget.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 220, Math.max(58, rect.bottom + 6));
  const left = Math.min(window.innerWidth - 315, Math.max(16, rect.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
}

function renderTimetable() {
  if (!state.weekData) return;
  const days = buildDayItems(state.weekData);
  updateOverviewStrip(days);

  const weekEnd = addDaysIso(state.weekData.week_start, 6);
  $("#week-range-label").textContent = `${state.weekData.week_start} – ${weekEnd}`;

  // 1. Agenda List View (with 35ms staggered cascade)
  const agendaEl = clearNode($("#agenda-view"));
  const activeDays = days.filter((d) => d.items.length > 0);
  let staggerIndex = 0;

  if (!activeDays.length) {
    agendaEl.append(el("p", { class: "empty-state" }, "No study sessions or classes scheduled for this week."));
  } else {
    for (const day of activeDays) {
      const group = el(
        "div",
        { class: "agenda-day-group" },
        el(
          "div",
          { class: "agenda-day-header" },
          el("span", {}, `${day.dayName} · ${day.dateKey}`),
          el("span", {}, `${day.items.length} item(s)`),
        ),
      );

      for (const item of day.items) {
        const isScheduled = item.kind === "scheduled";
        const isCompleted = isScheduled && state.completedBlockIds.has(item.block_id);
        const isPinned = isScheduled && state.pinnedBlockIds.has(item.block_id);

        const tags = [el("span", { class: "duration-pill" }, `${item.duration_minutes}m`)];
        if (isScheduled) {
          const pInfo = priorityInfo(item.task && item.task.importance);
          tags.push(el("span", { class: pInfo.cls }, pInfo.label));
          if (isPinned) tags.push(el("span", { class: "priority-tag tag-medium" }, "📌 Pinned"));
          if (isCompleted) tags.push(el("span", { class: "priority-tag tag-low" }, "✓ Completed"));
        } else {
          const label = item.category === "busy" ? "🔒 Busy" : `🔒 ${item.category}`;
          tags.push(el("span", { class: "priority-tag tag-fixed" }, label));
        }

        const delayMs = staggerIndex * 35;
        staggerIndex += 1;

        const cardNode = el(
          "article",
          {
            class: [
              "timetable-card",
              isScheduled ? "card-study-block" : "card-fixed-slot",
              isCompleted ? "is-completed" : "",
              isPinned ? "is-pinned" : "",
            ]
              .filter(Boolean)
              .join(" "),
            style: `animation-delay: ${delayMs}ms`,
            onclick: isScheduled ? (e) => openBlockPopover(item, e) : null,
          },
          el(
            "div",
            { class: "card-left-info" },
            el("span", { class: "card-time-mono" }, formatTimeRange(item.start_time, item.end_time)),
            el("span", { class: "card-title-text" }, item.title),
          ),
          el("div", { class: "card-right-tags" }, tags),
        );

        group.append(cardNode);
      }
      agendaEl.append(group);
    }
  }

  // 2. 7-Day Board View
  const gridEl = clearNode($("#grid-view"));
  let boardStagger = 0;
  for (const day of days) {
    const col = el(
      "div",
      { class: "board-column" },
      el(
        "div",
        { class: "board-col-header" },
        el("span", {}, day.dayName),
        el("span", {}, day.dateKey.slice(5)),
      ),
    );
    for (const item of day.items) {
      const isScheduled = item.kind === "scheduled";
      const isCompleted = isScheduled && state.completedBlockIds.has(item.block_id);
      const isPinned = isScheduled && state.pinnedBlockIds.has(item.block_id);
      const cardNode = el(
        "div",
        {
          class: [
            "board-card",
            isScheduled ? "card-study-block" : "card-fixed-slot",
            isCompleted ? "is-completed" : "",
            isPinned ? "is-pinned" : "",
          ]
            .filter(Boolean)
            .join(" "),
          style: `animation-delay: ${boardStagger * 25}ms`,
          onclick: isScheduled ? (e) => openBlockPopover(item, e) : null,
        },
        el("span", { class: "card-time-mono" }, `${formatTimeRange(item.start_time, item.end_time)} (${item.duration_minutes}m)`),
        el("span", { class: "card-title-text" }, `${isPinned ? "📌 " : ""}${item.title}`),
      );
      boardStagger += 1;
      col.append(cardNode);
    }
    gridEl.append(col);
  }

  $("#agenda-view").hidden = state.viewMode !== "agenda";
  $("#grid-view").hidden = state.viewMode !== "grid";
}

async function loadWeekSchedule() {
  const data = await fetchJson(
    `/api/schedule/week?week_start=${encodeURIComponent(state.weekStart)}&reference_now=${encodeURIComponent(state.referenceNow)}`,
  );
  state.weekData = data;
  renderTimetable();
}

// ---------------- Schedule Tasks with Shimmer Skeleton Loader ----------------
async function submitScheduleRequest(text, draftId = null) {
  const clean = (text || "").trim();
  if (!clean) return;
  const btn = $("#schedule-btn");
  const skeleton = $("#skeleton-loader");
  btn.disabled = true;
  skeleton.hidden = false;

  try {
    const resp = await fetchJson("/api/schedule", {
      method: "POST",
      body: JSON.stringify({
        user_input: clean,
        reference_now: state.referenceNow,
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

// ---------------- Initialize Event Listeners ----------------
async function initPlanner() {
  $("#schedule-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitScheduleRequest($("#nl-input").value, state.activeDraftId);
  });

  $("#clear-input-btn").addEventListener("click", () => {
    $("#nl-input").value = "";
    $("#nl-input").focus();
  });

  // Quick Suggestion Chips: smoothly fill and focus the input
  document.querySelectorAll("[data-suggestion]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const input = $("#nl-input");
      input.value = chip.dataset.suggestion;
      input.focus();
    });
  });

  // Contextual Callout actions
  $("#action-dismiss-btn").addEventListener("click", hideContextualCallout);

  $("#clarify-submit-btn").addEventListener("click", () => {
    const reply = $("#clarify-input").value;
    submitScheduleRequest(reply, state.activeDraftId);
  });

  $("#proposal-approve-btn").addEventListener("click", async () => {
    if (!state.activeProposalId) return;
    const resp = await fetchJson(`/api/proposals/${encodeURIComponent(state.activeProposalId)}/approve`, {
      method: "POST",
      body: JSON.stringify({ reference_now: state.referenceNow }),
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

  document.querySelectorAll("[data-overload-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const resp = await fetchJson("/api/overload/resolve", {
        method: "POST",
        body: JSON.stringify({
          action: btn.dataset.overloadAction,
          proposal_id: state.activeProposalId,
          reference_now: state.referenceNow,
        }),
      });
      state.activeProposalId = null;
      renderContextualCallout(resp);
      await loadWeekSchedule();
    });
  });

  $("#manual-submit-btn").addEventListener("click", async () => {
    const title = $("#manual-title").value.trim();
    if (!title) return;
    const resp = await fetchJson("/api/manual", {
      method: "POST",
      body: JSON.stringify({
        title,
        estimated_minutes: Number($("#manual-minutes").value || 60),
        importance: Number($("#manual-importance").value || 3),
        deadline: $("#manual-deadline").value || "2026-10-28T21:00",
        reference_now: state.referenceNow,
      }),
    });
    renderContextualCallout(resp);
    await loadWeekSchedule();
  });

  // Popover Pin & Complete actions
  $("#popover-close-btn").addEventListener("click", () => {
    $("#block-popover").hidden = true;
  });

  $("#popover-pin-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk) return;
    $("#block-popover").hidden = true;
    await fetchJson("/api/block/pin", {
      method: "POST",
      body: JSON.stringify({
        block_id: blk.block_id,
        task_id: blk.task_id,
        start_time: blk.start_time,
        end_time: blk.end_time,
        title: blk.title,
        reference_now: state.referenceNow,
      }),
    });
    state.pinnedBlockIds.add(blk.block_id);
    await loadWeekSchedule();
    showToast("Time slot pinned");
  });

  $("#popover-complete-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk) return;
    $("#block-popover").hidden = true;
    await fetchJson("/api/block/complete", {
      method: "POST",
      body: JSON.stringify({
        block_id: blk.block_id,
        task_id: blk.task_id,
        reference_now: state.referenceNow,
      }),
    });
    state.completedBlockIds.add(blk.block_id);
    renderTimetable();
    showToast("Task completed");
  });

  // "+ Block Busy Time" Modal (POST /api/disrupt)
  const busyModal = $("#busy-modal-backdrop");
  $("#block-busy-btn").addEventListener("click", () => {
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
    const date = $("#busy-date").value || state.weekStart;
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
        reference_now: state.referenceNow,
      }),
    });
    await loadWeekSchedule();
    showToast("Schedule updated");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      busyModal.hidden = true;
      $("#block-popover").hidden = true;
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
    state.weekStart = "2026-10-26";
    loadWeekSchedule();
  });

  $("#export-ics-btn").addEventListener("click", exportIcsFile);

  await loadWeekSchedule();
}

initPlanner();
