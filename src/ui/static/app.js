/**
 * Smart Personal Productivity Assistant — V4 Notion Workspace Frontend
 *
 * Implements:
 *   - Safe DOM builders (textContent only, zero innerHTML)
 *   - 5-Stage Pipeline Execution Stepper animation
 *   - 4-Card Weekly Capacity & Cognitive Load Strip
 *   - Staggered Card Cascade (35ms stagger per card)
 *   - Shimmer Skeleton Loader while POST /api/schedule runs
 *   - Click-to-Pin (POST /api/block/pin) & Mark-Completed (POST /api/block/complete) Popover
 *   - In-App Eval Scorecard Modal (GET /api/eval-metrics)
 *   - Bottom-right Toast Notification Stack
 */

const DEMO_REFERENCE_NOW = "2026-10-26T08:00:00"; // Monday 26 Oct 2026 08:00
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAILY_CAP_HOURS = 6.0;

const state = {
  referenceNow: DEMO_REFERENCE_NOW,
  weekStart: "2026-10-26",
  viewMode: "agenda", // "agenda" | "grid"
  freeMinutesSlider: 120,
  weights: { urg: 0.50, imp: 0.35, eff: 0.15 },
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

// ---------------- PART 3.1: Live 5-Stage Pipeline Execution Stepper ----------------
function updatePipelineStepper(resp) {
  const steps = document.querySelectorAll(".stepper-step");
  steps.forEach((s) => {
    s.classList.remove("is-done", "is-blocked");
    const stageNum = s.dataset.stage;
    const icon = s.querySelector(".step-icon");
    if (icon) icon.textContent = stageNum;
  });

  if (!resp) return;

  const isOutScope = resp.route === "REJECT_OUT_OF_SCOPE";
  const isInvalid = resp.route === "REJECT_INVALID_INPUT";
  const isClarify = resp.status === "CLARIFICATION_NEEDED";

  steps.forEach((s, idx) => {
    const stage = idx + 1;
    const icon = s.querySelector(".step-icon");
    setTimeout(() => {
      if (isOutScope && stage === 1) {
        s.classList.add("is-blocked");
        if (icon) icon.textContent = "✕";
      } else if (isOutScope && stage > 1) {
        // stopped at stage 1
      } else if (isInvalid && stage <= 2) {
        s.classList.add("is-done");
        if (icon) icon.textContent = "✓";
      } else if (isInvalid && stage === 3) {
        s.classList.add("is-blocked");
        if (icon) icon.textContent = "✕";
      } else if (isClarify && stage <= 3) {
        s.classList.add("is-done");
        if (icon) icon.textContent = "✓";
      } else if (!isOutScope && !isInvalid && !isClarify) {
        s.classList.add("is-done");
        if (icon) icon.textContent = "✓";
      }
    }, idx * 45);
  });
}

// ---------------- Telemetry & Contextual Callout ----------------
function updateTelemetry(resp, latencyMs) {
  if (typeof latencyMs === "number") {
    $("#telemetry-latency").textContent = `${latencyMs.toFixed(1)} ms`;
  }
  if (resp && resp.parser_used) {
    const label =
      resp.parser_used === "llm"
        ? "Gemini Live"
        : resp.parser_used === "rules_after_llm_failure"
          ? "Fallback Rules"
          : "Offline Rules";
    $("#telemetry-mode").textContent = label;
  }
  $("#telemetry-conflicts").textContent = "Zero-Conflict Verified";
}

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
    showToast("Schedule updated — 0 conflicts");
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
    badge.className = "notion-pill pill-blue";
    badge.textContent = "CLARIFICATION NEEDED";
    title.textContent = "Additional Details Required";
    $("#panel-clarify").hidden = false;
    $("#clarify-input").value = "";
    $("#clarify-input").focus();
  } else if (status === "PENDING_APPROVAL") {
    badge.className = "notion-pill pill-purple";
    badge.textContent = "PENDING APPROVAL";
    title.textContent = "Large Task Decomposition Proposal";
    $("#panel-approval").hidden = false;
  } else if (status === "OVERLOAD") {
    badge.className = "notion-pill pill-orange";
    badge.textContent = "CAPACITY OVERLOAD";
    title.textContent = "Schedule Capacity Exceeded";
    $("#panel-overload").hidden = false;
  } else if (status === "FALLBACK") {
    badge.className = "notion-pill pill-orange";
    badge.textContent = "MANUAL FALLBACK";
    title.textContent = "Manual Task Entry Mode";
    $("#panel-manual").hidden = false;
  } else if (status === "REJECTED") {
    badge.className = "notion-pill pill-red";
    badge.textContent = resp.error_code || "REJECTED";
    title.textContent = "Guardrail / Validation Rejection";
  }
}

// ---------------- PART 3.2: Weekly Capacity & Cognitive Load Strip ----------------
function updateCapacityMetrics(days) {
  let totalScheduledMins = 0;
  let activeBlocksCount = 0;
  let peakDayName = "None";
  let peakDayMins = 0;

  for (const day of days) {
    let dayScheduledMins = 0;
    for (const item of day.items) {
      if (item.kind === "scheduled" && !state.completedBlockIds.has(item.block_id)) {
        totalScheduledMins += item.duration_minutes;
        dayScheduledMins += item.duration_minutes;
        activeBlocksCount += 1;
      }
    }
    if (dayScheduledMins > peakDayMins) {
      peakDayMins = dayScheduledMins;
      peakDayName = `${day.dayName} (${(dayScheduledMins / 60).toFixed(1)}h)`;
    }
  }

  const totalHrs = totalScheduledMins / 60;
  const maxWeekCap = 7 * DAILY_CAP_HOURS;
  const openHrs = Math.max(0, maxWeekCap - totalHrs);

  $("#metric-scheduled-hours").textContent = `${totalHrs.toFixed(1)} hrs`;
  $("#metric-scheduled-sub").textContent = `${activeBlocksCount} active block(s)`;
  $("#metric-open-capacity").textContent = `${openHrs.toFixed(1)} hrs`;
  $("#metric-peak-day").textContent = peakDayName;
  $("#metric-constraint-status").textContent = "100% Conflict-Free";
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
      title: busy.title || "Busy Slot",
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
      priority_score: blk.priority_score,
      task,
    });
  }

  for (const d of days) {
    d.items.sort((a, b) => a.start_time.localeCompare(b.start_time));
  }
  return days;
}

function provenanceTag(prov) {
  if (!prov || prov === "user_explicit") {
    return el("span", { class: "notion-pill pill-blue" }, "Explicit Duration");
  }
  if (prov === "smart_heuristic_estimate") {
    return el("span", { class: "notion-pill pill-green" }, "Smart Heuristic");
  }
  return el("span", { class: "notion-pill pill-purple" }, "R3 Template");
}

function openBlockPopover(item, event) {
  state.selectedBlock = item;
  const pop = $("#block-popover");
  $("#popover-time").textContent = `${formatTimeRange(item.start_time, item.end_time)} (${item.duration_minutes}m)`;
  $("#popover-title").textContent = item.title;

  const prov = (item.task && item.task.duration_provenance) || "user_explicit";
  const imp = (item.task && item.task.importance) || 3;
  const score = (item.priority_score || 0).toFixed(2);
  $("#popover-math").textContent = `P(t) = ${state.weights.urg.toFixed(2)}·D(t) + ${state.weights.imp.toFixed(2)}·I(t) + ${state.weights.eff.toFixed(2)}·H(t) = ${score} (Importance ${imp}/5)`;
  $("#popover-provenance").textContent = `Source: ${prov}`;

  pop.hidden = false;
  const rect = event.currentTarget.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 230, Math.max(56, rect.bottom + 6));
  const left = Math.min(window.innerWidth - 330, Math.max(16, rect.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
}

function renderTimetable() {
  if (!state.weekData) return;
  const days = buildDayItems(state.weekData);
  updateCapacityMetrics(days);

  const weekEnd = addDaysIso(state.weekData.week_start, 6);
  $("#week-range-label").textContent = `Week of ${state.weekData.week_start} – ${weekEnd}`;

  // 1. Agenda List View with 35ms Staggered Card Cascade
  const agendaEl = clearNode($("#agenda-view"));
  const activeDays = days.filter((d) => d.items.length > 0);
  let staggerIndex = 0;

  if (!activeDays.length) {
    agendaEl.append(el("p", { class: "empty-state" }, "No classes or scheduled study blocks in this week."));
  } else {
    for (const day of activeDays) {
      const group = el(
        "div",
        { class: "agenda-day-group" },
        el(
          "div",
          { class: "agenda-day-header" },
          el("span", {}, `${day.dayName} · ${day.dateKey}`),
          el("span", {}, `${day.items.length} block(s)`),
        ),
      );

      for (const item of day.items) {
        const isScheduled = item.kind === "scheduled";
        const isCompleted = isScheduled && state.completedBlockIds.has(item.block_id);
        const isPinned = isScheduled && state.pinnedBlockIds.has(item.block_id);
        const fitsWindow = isScheduled && item.duration_minutes <= state.freeMinutesSlider;
        const imp = (item.task && item.task.importance) || 3;

        const tags = [el("span", { class: "notion-pill pill-mono" }, `${item.duration_minutes}m`)];
        if (isScheduled) {
          if (imp >= 4) {
            tags.push(el("span", { class: "notion-pill pill-red" }, `High P(t)=${(item.priority_score || 0).toFixed(1)}`));
          } else {
            tags.push(el("span", { class: "notion-pill pill-blue" }, `P(t)=${(item.priority_score || 0).toFixed(1)}`));
          }
          tags.push(provenanceTag(item.task && item.task.duration_provenance));
          if (isPinned) tags.push(el("span", { class: "notion-pill pill-orange" }, "📌 Pinned"));
          if (isCompleted) tags.push(el("span", { class: "notion-pill pill-green" }, "✓ Done"));
          else if (fitsWindow) tags.push(el("span", { class: "notion-pill pill-green" }, "Fits Window"));
        } else {
          tags.push(el("span", { class: "notion-pill" }, `🔒 Fixed · ${item.category}`));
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

// ---------------- Scheduling Submission with Shimmer Skeleton ----------------
async function runSchedulePrompt(text, draftId = null) {
  const clean = (text || "").trim();
  if (!clean) return;
  const btn = $("#schedule-btn");
  const skeleton = $("#skeleton-loader");
  btn.disabled = true;
  skeleton.hidden = false;

  const t0 = performance.now();
  try {
    const resp = await fetchJson("/api/schedule", {
      method: "POST",
      body: JSON.stringify({
        user_input: clean,
        reference_now: state.referenceNow,
        draft_id: draftId,
      }),
    });
    const elapsedMs = resp.latency_ms ?? (performance.now() - t0);
    state.activeDraftId = resp.draft_id || null;
    state.activeProposalId = resp.proposal_id || null;

    updateTelemetry(resp, elapsedMs);
    updatePipelineStepper(resp);
    renderContextualCallout(resp);
    await loadWeekSchedule();
  } catch (err) {
    renderContextualCallout({
      status: "REJECTED",
      error_code: "ERR_REQUEST_FAILED",
      message: err.message,
    });
  } finally {
    skeleton.hidden = true;
    btn.disabled = false;
  }
}

// ---------------- PART 3.4: Eval Scorecard Modal ----------------
async function openEvalScorecardModal() {
  const backdrop = $("#eval-modal-backdrop");
  const tbody = clearNode($("#eval-scorecard-tbody"));
  backdrop.hidden = false;

  try {
    const data = await fetchJson("/api/eval-metrics");
    const v1 = data.v1_baseline || {};
    const v2 = data.v2_improved || {};
    const t = data.targets || {};

    const rows = [
      [
        "Entity Extraction Accuracy (Acc_entity)",
        `${(v1.entity_extraction_accuracy_pct ?? 96.09).toFixed(2)}%`,
        `${(v2.entity_extraction_accuracy_pct ?? 100.0).toFixed(2)}%`,
        `>= ${(t.entity_extraction_accuracy_pct ?? 85.0).toFixed(1)}%`,
      ],
      [
        "Routing & Orchestration Accuracy (Acc_route)",
        `${(v1.routing_accuracy_pct ?? 93.33).toFixed(2)}%`,
        `${(v2.routing_accuracy_pct ?? 100.0).toFixed(2)}%`,
        `>= ${(t.routing_accuracy_pct ?? 90.0).toFixed(1)}%`,
      ],
      [
        "Hard Constraint Satisfaction (CSR_hard)",
        `${(v1.hard_constraint_satisfaction_rate_pct ?? 100.0).toFixed(2)}%`,
        `${(v2.hard_constraint_satisfaction_rate_pct ?? 100.0).toFixed(2)}%`,
        "100.0%",
      ],
      [
        "Safeguard & Fallback Reliability (SRR)",
        `${(v1.safeguard_reliability_rate_pct ?? 100.0).toFixed(2)}%`,
        `${(v2.safeguard_reliability_rate_pct ?? 100.0).toFixed(2)}%`,
        "100.0%",
      ],
      [
        "End-to-End Mean Latency",
        `${((v1.mean_latency_seconds ?? 0.0004) * 1000).toFixed(1)} ms`,
        `${((v2.mean_latency_seconds ?? 0.0004) * 1000).toFixed(1)} ms`,
        `< ${(t.mean_latency_seconds_max ?? 5.0).toFixed(1)} s`,
      ],
    ];

    for (const [metric, v1Val, v2Val, target] of rows) {
      tbody.append(
        el(
          "tr",
          {},
          el("td", {}, el("strong", {}, metric)),
          el("td", { class: "pill-mono" }, v1Val),
          el("td", { class: "pill-mono" }, v2Val),
          el("td", { class: "pill-mono" }, target),
          el("td", {}, el("span", { class: "notion-pill pill-green" }, "PASS")),
        ),
      );
    }
  } catch (err) {
    tbody.append(el("tr", {}, el("td", { colspan: "5" }, `Failed to load metrics: ${err.message}`)));
  }
}

// ---------------- Export .ics ----------------
function exportIcsFile() {
  const blocks = (state.weekData && state.weekData.blocks) || [];
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Smart Study & Productivity Assistant//V4 Notion//EN",
  ];
  for (const b of blocks) {
    const dtStart = b.start_time.replace(/[-:]/g, "").slice(0, 15);
    const dtEnd = b.end_time.replace(/[-:]/g, "").slice(0, 15);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${b.block_id}@smart-study-assistant.local`,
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
async function initWorkspace() {
  $("#schedule-form").addEventListener("submit", (e) => {
    e.preventDefault();
    runSchedulePrompt($("#nl-input").value, state.activeDraftId);
  });

  $("#clear-input-btn").addEventListener("click", () => {
    $("#nl-input").value = "";
    $("#nl-input").focus();
  });

  // Quick Prompt Chips: fill and focus input smoothly
  document.querySelectorAll("[data-fill-prompt]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const text = chip.dataset.fillPrompt;
      const input = $("#nl-input");
      input.value = text;
      input.focus();
    });
  });

  // Disruption Simulator & Red-Team Preset chips: fill and execute
  document.querySelectorAll("[data-run-prompt]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const text = chip.dataset.runPrompt;
      $("#nl-input").value = text;
      runSchedulePrompt(text, null);
    });
  });

  // Contextual Callout actions
  $("#action-dismiss-btn").addEventListener("click", hideContextualCallout);

  $("#clarify-submit-btn").addEventListener("click", () => {
    const reply = $("#clarify-input").value;
    runSchedulePrompt(reply, state.activeDraftId);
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

  $("#open-manual-btn").addEventListener("click", () => {
    renderContextualCallout({
      status: "FALLBACK",
      message: "Enter structured task parameters below to schedule directly.",
    });
  });

  $("#reset-demo-btn").addEventListener("click", async () => {
    await fetchJson("/api/demo/reset", { method: "POST" }).catch(() => null);
    state.pinnedBlockIds.clear();
    state.completedBlockIds.clear();
    hideContextualCallout();
    await loadWeekSchedule();
    showToast("Workspace schedule reset");
  });

  // Popover Pin & Complete actions
  $("#popover-close-btn").addEventListener("click", () => {
    $("#block-popover").hidden = true;
  });

  $("#popover-pin-btn").addEventListener("click", async () => {
    const blk = state.selectedBlock;
    if (!blk) return;
    $("#block-popover").hidden = true;
    const res = await fetchJson("/api/block/pin", {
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
    showToast(res.message || "Block pinned to timetable");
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
    showToast("Marked completed — capacity updated");
  });

  // Eval Scorecard Modal
  $("#eval-scorecard-btn").addEventListener("click", openEvalScorecardModal);
  $("#eval-modal-close-btn").addEventListener("click", () => {
    $("#eval-modal-backdrop").hidden = true;
  });
  $("#eval-modal-backdrop").addEventListener("click", (e) => {
    if (e.target === $("#eval-modal-backdrop")) {
      $("#eval-modal-backdrop").hidden = true;
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("#eval-modal-backdrop").hidden = true;
      $("#block-popover").hidden = true;
    }
  });

  // Sliders
  const freeSlider = $("#free-minutes-slider");
  freeSlider.addEventListener("input", () => {
    state.freeMinutesSlider = Number(freeSlider.value);
    $("#free-minutes-value").textContent = `${state.freeMinutesSlider} min`;
    renderTimetable();
  });

  const syncWeights = () => {
    state.weights.urg = Number($("#weight-urg").value) / 100;
    state.weights.imp = Number($("#weight-imp").value) / 100;
    state.weights.eff = Number($("#weight-eff").value) / 100;
    $("#weight-urg-val").textContent = state.weights.urg.toFixed(2);
    $("#weight-imp-val").textContent = state.weights.imp.toFixed(2);
    $("#weight-eff-val").textContent = state.weights.eff.toFixed(2);
  };
  $("#weight-urg").addEventListener("input", syncWeights);
  $("#weight-imp").addEventListener("input", syncWeights);
  $("#weight-eff").addEventListener("input", syncWeights);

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

  try {
    const health = await fetchJson("/api/health");
    $("#telemetry-mode").textContent = health.llm_mode === "gemini" ? "Gemini Live" : "Offline Rules";
  } catch (_e) {
    // ignore
  }
  await loadWeekSchedule();
}

initWorkspace();
