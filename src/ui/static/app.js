/**
 * Smart Personal Productivity Assistant — V3 Clean Dashboard Frontend
 * Uses safe DOM creation (textContent only, zero innerHTML) and connects to:
 *   POST /api/chat (or /api/schedule)
 *   GET  /api/schedule/week
 *   GET  /api/health
 *   POST /api/proposals/{id}/approve & /reject
 *   POST /api/tasks/manual
 *   POST /api/demo/reset
 */

const DEMO_REFERENCE_NOW = "2026-10-26T08:00:00"; // Monday 26 Oct 2026 08:00
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const state = {
  referenceNow: DEMO_REFERENCE_NOW,
  weekStart: "2026-10-26",
  viewMode: "agenda", // "agenda" | "grid"
  freeMinutesSlider: 120,
  weights: { urg: 0.50, imp: 0.35, eff: 0.15 },
  activeDraftId: null,
  activeProposalId: null,
  lastResponse: null,
  weekData: null,
};

const $ = (sel) => document.querySelector(sel);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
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
  const s = startIso.slice(11, 16);
  const e = endIso.slice(11, 16);
  return `${s} – ${e}`;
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
    throw new Error(data.detail || `HTTP ${res.status}`);
  }
  return data;
}

// ---------------- Telemetry & Header ----------------
function updateTelemetry(resp, latencyMs) {
  if (typeof latencyMs === "number") {
    $("#telemetry-latency").textContent = `${latencyMs.toFixed(1)} ms`;
  }
  if (resp && resp.parser_used) {
    const modeLabel =
      resp.parser_used === "llm"
        ? "Gemini Live"
        : resp.parser_used === "rules_after_llm_failure"
          ? "Fallback Rules"
          : "Offline Rules";
    $("#telemetry-mode").textContent = modeLabel;
  }
  $("#telemetry-conflicts").textContent = "0 Conflicts";
}

// ---------------- Contextual Action Card ----------------
function hideContextualCard() {
  const card = $("#contextual-action-card");
  card.hidden = true;
  $("#panel-clarify").hidden = true;
  $("#panel-approval").hidden = true;
  $("#panel-overload").hidden = true;
  $("#panel-manual").hidden = true;
}

function showContextualCard(resp) {
  const status = resp.status;
  const okBanner = $("#ok-status-banner");

  if (status === "OK" || status === "QUERY_RESULT") {
    hideContextualCard();
    okBanner.textContent = resp.message || "Scheduled with zero fixed-slot conflicts.";
    okBanner.hidden = false;
    return;
  }

  okBanner.hidden = true;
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
    badge.className = "telemetry-badge badge-indigo";
    badge.textContent = "CLARIFICATION NEEDED";
    title.textContent = "Additional Details Required";
    $("#panel-clarify").hidden = false;
    $("#clarify-input").value = "";
    $("#clarify-input").focus();
  } else if (status === "PENDING_APPROVAL") {
    badge.className = "telemetry-badge badge-indigo";
    badge.textContent = "PENDING APPROVAL";
    title.textContent = "Large Task Decomposition Proposal";
    $("#panel-approval").hidden = false;
  } else if (status === "OVERLOAD") {
    badge.className = "telemetry-badge badge-amber";
    badge.textContent = "CAPACITY OVERLOAD";
    title.textContent = "Schedule Capacity Exceeded";
    $("#panel-overload").hidden = false;
  } else if (status === "FALLBACK") {
    badge.className = "telemetry-badge badge-amber";
    badge.textContent = "MANUAL FALLBACK";
    title.textContent = "Manual Task Entry Mode";
    $("#panel-manual").hidden = false;
    const firstTask = (resp.extracted_tasks || [])[0];
    if (firstTask) {
      $("#manual-title").value = firstTask.title || "";
      $("#manual-minutes").value = firstTask.estimated_minutes || 60;
    }
  } else if (status === "REJECTED") {
    badge.className = "telemetry-badge badge-rose";
    badge.textContent = resp.error_code || "REJECTED";
    title.textContent = "Guardrail / Validation Rejection";
  }
}

// ---------------- Timetable Rendering (Agenda & 7-Day Grid) ----------------
function buildDayItems(weekData) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const dateKey = addDaysIso(weekData.week_start, i);
    return { index: i, dayName: DAY_NAMES[i], dateKey, items: [] };
  });
  const byDate = new Map(days.map((d) => [d.dateKey, d]));
  const tasksById = new Map((weekData.tasks || []).map((t) => [t.task_id, t]));

  // 1. Fixed university classes / labs / meetings (skip overnight sleep slots to keep timetable uncluttered)
  for (const slot of weekData.fixed_slots || []) {
    if (slot.category === "sleep") continue;
    const dateKey = slot.start_time.slice(0, 10);
    const bucket = byDate.get(dateKey);
    if (!bucket) continue;
    bucket.items.push({
      kind: "fixed",
      start_time: slot.start_time,
      end_time: slot.end_time,
      title: slot.title,
      category: slot.category,
      duration_minutes: Math.max(
        15,
        Math.round((new Date(slot.end_time) - new Date(slot.start_time)) / 60000),
      ),
    });
  }

  // 2. User-reported busy intervals
  for (const busy of weekData.busy_slots || []) {
    const dateKey = busy.start_time.slice(0, 10);
    const bucket = byDate.get(dateKey);
    if (!bucket) continue;
    bucket.items.push({
      kind: "fixed",
      start_time: busy.start_time,
      end_time: busy.end_time,
      title: busy.title || "Busy Slot",
      category: "busy",
      duration_minutes: Math.max(
        15,
        Math.round((new Date(busy.end_time) - new Date(busy.start_time)) / 60000),
      ),
    });
  }

  // 3. Scheduled task blocks
  for (const blk of weekData.blocks || []) {
    const dateKey = blk.start_time.slice(0, 10);
    const bucket = byDate.get(dateKey);
    if (!bucket) continue;
    const task = tasksById.get(blk.task_id);
    bucket.items.push({
      kind: "scheduled",
      start_time: blk.start_time,
      end_time: blk.end_time,
      title: blk.title,
      duration_minutes: blk.duration_minutes,
      priority_score: blk.priority_score,
      task,
    });
  }

  for (const d of days) {
    d.items.sort((a, b) => a.start_time.localeCompare(b.start_time));
  }
  return days;
}

function renderTimetable() {
  if (!state.weekData) return;
  const days = buildDayItems(state.weekData);
  const weekEnd = addDaysIso(state.weekData.week_start, 6);
  $("#week-range-label").textContent = `Week of ${state.weekData.week_start} to ${weekEnd}`;

  // 1. Render Agenda List View
  const agendaEl = clearNode($("#agenda-view"));
  const activeDays = days.filter((d) => d.items.length > 0);

  if (!activeDays.length) {
    agendaEl.append(el("p", { class: "empty-state" }, "No classes or scheduled tasks for this week."));
  } else {
    for (const day of activeDays) {
      const group = el(
        "div",
        { class: "agenda-day-group" },
        el(
          "div",
          { class: "agenda-day-header" },
          el("span", {}, `${day.dayName} · ${day.dateKey}`),
          el("span", { class: "agenda-day-count" }, `${day.items.length} item(s)`),
        ),
      );

      for (const item of day.items) {
        const isScheduled = item.kind === "scheduled";
        const fitsSlider = isScheduled && item.duration_minutes <= state.freeMinutesSlider;
        const cardClass = [
          "slot-card",
          isScheduled ? "slot-card-scheduled" : "slot-card-fixed",
          fitsSlider ? "fits-free-window" : "",
        ]
          .filter(Boolean)
          .join(" ");

        const badges = [
          el("span", { class: "pill-badge" }, `${item.duration_minutes}m`),
        ];
        if (isScheduled) {
          badges.push(
            el("span", { class: "pill-badge pill-indigo" }, `P(t) = ${(item.priority_score || 0).toFixed(1)}`),
          );
          if (fitsSlider) {
            badges.push(el("span", { class: "pill-badge pill-emerald" }, "Fits Free Window"));
          }
        } else {
          badges.push(el("span", { class: "pill-badge" }, `Fixed · ${item.category}`));
        }

        const cardNode = el(
          "article",
          { class: cardClass },
          el(
            "div",
            { class: "slot-top-row" },
            el(
              "div",
              { class: "slot-time-title" },
              el("span", { class: "slot-time" }, formatTimeRange(item.start_time, item.end_time)),
              el("span", { class: "slot-title" }, item.title),
            ),
            el("div", { class: "slot-badges" }, badges),
          ),
        );

        if (isScheduled) {
          const prov = (item.task && item.task.duration_provenance) || "user_explicit";
          const imp = (item.task && item.task.importance) || 3;
          const dl = (item.task && item.task.deadline) ? item.task.deadline.replace("T", " ").slice(0, 16) : "—";
          cardNode.append(
            el(
              "details",
              { class: "slot-math-details" },
              el("summary", {}, "Priority Score math & duration provenance"),
              el(
                "div",
                { class: "slot-math-box" },
                el(
                  "span",
                  {},
                  `Formula: P(t) = ${state.weights.urg.toFixed(2)}*D(t) + ${state.weights.imp.toFixed(2)}*I(t) + ${state.weights.eff.toFixed(2)}*H(t) = ${(item.priority_score || 0).toFixed(2)}`,
                ),
                el("span", {}, `Importance: ${imp}/5 | Deadline: ${dl}`),
                el("span", {}, `duration_provenance: ${prov}`),
              ),
            ),
          );
        }

        group.append(cardNode);
      }
      agendaEl.append(group);
    }
  }

  // 2. Render 7-Day Grid View
  const gridEl = clearNode($("#grid-view"));
  for (const day of days) {
    const col = el(
      "div",
      { class: "grid-day-col" },
      el("div", { class: "grid-day-title" }, `${day.dayName} ${day.dateKey.slice(5)}`),
    );
    for (const item of day.items) {
      const isScheduled = item.kind === "scheduled";
      const fitsSlider = isScheduled && item.duration_minutes <= state.freeMinutesSlider;
      const evClass = [
        "grid-event",
        isScheduled ? "" : "is-fixed",
        fitsSlider ? "fits-free-window" : "",
      ]
        .filter(Boolean)
        .join(" ");
      col.append(
        el(
          "div",
          { class: evClass },
          el("span", { class: "grid-event-time" }, `${formatTimeRange(item.start_time, item.end_time)} (${item.duration_minutes}m)`),
          el("span", { class: "grid-event-name" }, item.title),
        ),
      );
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

// ---------------- Actions & Handlers ----------------
async function submitNaturalLanguage(text, draftId = null) {
  const clean = (text || "").trim();
  if (!clean) return;
  const btn = $("#schedule-btn");
  btn.disabled = true;
  const t0 = performance.now();
  try {
    const resp = await fetchJson("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: clean,
        reference_now: state.referenceNow,
        draft_id: draftId,
      }),
    });
    const elapsedMs = performance.now() - t0;
    state.lastResponse = resp;
    state.activeDraftId = resp.draft_id || null;
    state.activeProposalId = resp.proposal_id || null;
    updateTelemetry(resp, elapsedMs);
    showContextualCard(resp);
    await loadWeekSchedule();
  } catch (err) {
    showContextualCard({
      status: "REJECTED",
      error_code: "ERR_REQUEST_FAILED",
      message: err.message,
    });
  } finally {
    btn.disabled = false;
  }
}

function exportIcs() {
  const blocks = (state.weekData && state.weekData.blocks) || [];
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Smart Personal Productivity Assistant//V3//EN",
  ];
  for (const b of blocks) {
    const dtStart = b.start_time.replace(/[-:]/g, "").slice(0, 15);
    const dtEnd = b.end_time.replace(/[-:]/g, "").slice(0, 15);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${b.block_id}@smart-assistant.local`,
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
  a.download = `schedule_${state.weekStart}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

async function initDashboard() {
  // Form submit
  $("#schedule-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitNaturalLanguage($("#nl-input").value, state.activeDraftId);
  });

  $("#clear-input-btn").addEventListener("click", () => {
    $("#nl-input").value = "";
    $("#nl-input").focus();
  });

  // Example chips & preset chips
  document.querySelectorAll("[data-prompt]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const prompt = chip.dataset.prompt;
      $("#nl-input").value = prompt;
      submitNaturalLanguage(prompt, null);
    });
  });

  // Contextual card buttons
  $("#action-dismiss-btn").addEventListener("click", hideContextualCard);

  $("#clarify-submit-btn").addEventListener("click", () => {
    const reply = $("#clarify-input").value;
    submitNaturalLanguage(reply, state.activeDraftId);
  });

  $("#proposal-approve-btn").addEventListener("click", async () => {
    if (!state.activeProposalId) return;
    const t0 = performance.now();
    const resp = await fetchJson(`/api/proposals/${encodeURIComponent(state.activeProposalId)}/approve`, {
      method: "POST",
      body: JSON.stringify({ reference_now: state.referenceNow }),
    });
    state.activeProposalId = null;
    updateTelemetry(resp, performance.now() - t0);
    showContextualCard(resp);
    await loadWeekSchedule();
  });

  $("#proposal-reject-btn").addEventListener("click", async () => {
    if (state.activeProposalId) {
      await fetchJson(`/api/proposals/${encodeURIComponent(state.activeProposalId)}/reject`, {
        method: "POST",
      }).catch(() => null);
      state.activeProposalId = null;
    }
    hideContextualCard();
  });

  // Overload 1-click buttons
  document.querySelectorAll("[data-overload-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.overloadAction;
      const resp = await fetchJson("/api/overload/resolve", {
        method: "POST",
        body: JSON.stringify({
          action,
          proposal_id: state.activeProposalId,
          reference_now: state.referenceNow,
        }),
      });
      state.activeProposalId = null;
      showContextualCard(resp);
      await loadWeekSchedule();
    });
  });

  // Manual form submission
  $("#manual-submit-btn").addEventListener("click", async () => {
    const title = $("#manual-title").value.trim();
    const minutes = Number($("#manual-minutes").value || 60);
    const importance = Number($("#manual-importance").value || 3);
    const deadlineVal = $("#manual-deadline").value || "2026-10-28T21:00";
    if (!title) return;
    const resp = await fetchJson("/api/manual", {
      method: "POST",
      body: JSON.stringify({
        title,
        estimated_minutes: minutes,
        importance,
        deadline: deadlineVal,
        reference_now: state.referenceNow,
      }),
    });
    showContextualCard(resp);
    await loadWeekSchedule();
  });

  $("#open-manual-btn").addEventListener("click", () => {
    showContextualCard({
      status: "FALLBACK",
      message: "Enter structured task parameters below to schedule directly without the LLM parser.",
      extracted_tasks: [],
    });
  });

  $("#reset-demo-btn").addEventListener("click", async () => {
    await fetchJson("/api/demo/reset", { method: "POST" }).catch(() => null);
    hideContextualCard();
    $("#ok-status-banner").hidden = true;
    await loadWeekSchedule();
  });

  // Free minutes slider
  const slider = $("#free-minutes-slider");
  slider.addEventListener("input", () => {
    state.freeMinutesSlider = Number(slider.value);
    $("#free-minutes-value").textContent = `${state.freeMinutesSlider} min`;
    renderTimetable();
  });

  // Priority weight sliders
  const updateWeights = () => {
    state.weights.urg = Number($("#weight-urg").value) / 100;
    state.weights.imp = Number($("#weight-imp").value) / 100;
    state.weights.eff = Number($("#weight-eff").value) / 100;
    $("#weight-urg-val").textContent = state.weights.urg.toFixed(2);
    $("#weight-imp-val").textContent = state.weights.imp.toFixed(2);
    $("#weight-eff-val").textContent = state.weights.eff.toFixed(2);
    renderTimetable();
  };
  $("#weight-urg").addEventListener("input", updateWeights);
  $("#weight-imp").addEventListener("input", updateWeights);
  $("#weight-eff").addEventListener("input", updateWeights);

  // View toggle: Agenda vs 7-Day Grid
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.viewMode = btn.dataset.view;
      document.querySelectorAll(".seg-btn").forEach((b) => {
        const active = b.dataset.view === state.viewMode;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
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

  $("#export-ics-btn").addEventListener("click", exportIcs);

  // Initial load
  try {
    const health = await fetchJson("/api/health");
    $("#telemetry-mode").textContent = health.llm_mode === "gemini" ? "Gemini Live" : "Offline Rules";
  } catch (_e) {
    // ignore
  }
  await loadWeekSchedule();
}

initDashboard();
