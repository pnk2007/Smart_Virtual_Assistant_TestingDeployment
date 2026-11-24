// Entry point: wires the chat, calendar, task actions (E6), demo time and dialogs together.

import { api, ApiError } from "./api.js";
import { renderCalendar, renderTaskList, taskActions, taskDetails, weekLabel } from "./calendar.js";
import { noteCard, renderResponse, resolveCard, taskRows } from "./cards.js";
import { confirmDialog, toast, wireCloseButtons } from "./dialogs.js";
import { $, append, clear, h, icon } from "./dom.js";
import { addDays, fmtDateYear, fmtDayShort, fmtTime, mondayOf, parseLocal, toDateKey, weekdayIndex } from "./format.js";
import { initManualForm, openManualForm } from "./manual-form.js";
import { emptyHighlights, loadDemo, referenceDate, resetWeekToNow, saveDemo, state } from "./state.js";
import { EXAMPLES, S } from "./strings.js";

const chatLog = $("#chat-log");
const input = $("#composer-input");

// ------------------------------------------------------------------------------------ chat log
function scrollToEnd() {
  chatLog.scrollTop = chatLog.scrollHeight;
}

function addToLog(node) {
  chatLog.append(node);
  scrollToEnd();
  return node;
}

function addUserMessage(text, label = S.you) {
  addToLog(h("div", { class: "msg" }, h("span", { class: "msg-meta-line" }, label), h("p", { class: "msg-user" }, text)));
}

function addError(error) {
  const message = error instanceof ApiError ? error.message : S.networkError;
  addToLog(h("div", { role: "alert" }, noteCard("danger", "x-circle", S.requestFailed, message)));
}

function setBusy(busy) {
  state.busy = busy;
  $("#send-btn").disabled = busy;
  $("#chat-log").setAttribute("aria-busy", String(busy));
}

async function withTyping(work) {
  setBusy(true);
  const typing = addToLog(h("p", { class: "typing", role: "status" }, icon("clock"), S.thinking));
  try {
    return await work();
  } catch (error) {
    addError(error);
    return null;
  } finally {
    typing.remove();
    setBusy(false);
  }
}

function welcome() {
  const examples = EXAMPLES.map((ex) =>
    h(
      "li",
      {},
      h(
        "button",
        {
          type: "button",
          class: "example-btn",
          onclick: async () => {
            // An example is a new request: drop a pending clarification so it is not read as the answer.
            if (state.draftId) await discardDraft();
            input.value = ex.text;
            input.focus();
          },
        },
        ex.text,
        h("span", { class: "example-route" }, ex.route),
      ),
    ),
  );
  addToLog(
    h(
      "article",
      { class: "card card-info welcome" },
      h("div", { class: "card-head" }, icon("cap"), h("span", {}, S.welcomeTitle)),
      h("p", {}, S.welcomeBody),
      h("details", { open: window.matchMedia("(min-width: 1024px)").matches }, h("summary", { class: "card-sub" }, S.examplesTitle), h("ul", { class: "examples" }, examples)),
    ),
  );
}

// ------------------------------------------------------------------------------------ drafts (UC06)
function setDraft(draftId) {
  state.draftId = draftId || null;
  $("#reply-banner").hidden = !state.draftId;
}

async function discardDraft() {
  const draft = state.draftId;
  setDraft(null);
  if (draft) await api.discardDraft(draft).catch(() => null);
  addToLog(noteCard("info", "info", S.cancel, S.draftDiscarded));
}

// --------------------------------------------------------------------------------- responses
function highlightsFrom(resp) {
  const blocks = resp.schedule_result ? resp.schedule_result.scheduled_blocks : [];
  const hl = emptyHighlights();
  if (resp.committed) blocks.forEach((b) => hl.newBlockIds.add(b.block_id));
  (resp.rescheduled_task_ids || []).forEach((id) => hl.movedTaskIds.add(id));
  (resp.preempted_task_ids || []).forEach((id) => hl.preemptedTaskIds.add(id));
  if (resp.status === "PENDING_APPROVAL" || (resp.route === "OVERLOAD_WARNING" && resp.proposal_id)) hl.proposalBlocks = blocks;
  return hl;
}

/** Moves the calendar to the week of the first block the response is about (if not visible). */
function followBlocks(resp) {
  const blocks = resp.schedule_result ? resp.schedule_result.scheduled_blocks : [];
  if (!blocks.length) return;
  const first = parseLocal([...blocks].sort((a, b) => a.start_time.localeCompare(b.start_time))[0].start_time);
  const key = toDateKey(mondayOf(first));
  if (key !== state.weekStart) {
    state.weekStart = key;
    state.selectedDay = weekdayIndex(first);
  }
}

async function handleResponse(resp) {
  setDraft(resp.draft_id);
  state.highlights = highlightsFrom(resp);
  addToLog(renderResponse(resp, cardHandlers));
  followBlocks(resp);
  await reloadWeek();
  if (resp.open_manual_form) {
    openManual(taskRows(resp.extracted_tasks), S.fallbackNote);
  }
}

async function send(text) {
  const message = text.trim();
  if (!message || state.busy) return;
  addUserMessage(message);
  input.value = "";
  const draft = state.draftId;
  const resp = await withTyping(() => api.chat(message, draft));
  if (resp) await handleResponse(resp);
  input.focus();
}

// ------------------------------------------------------------------------------- card handlers
const cardHandlers = {
  async approve(proposalId, card) {
    resolveCard(card, null);
    const resp = await withTyping(() => api.approve(proposalId));
    if (!resp) return;
    resolveCard(card, resp.committed ? S.approved : S.approveFailed);
    await handleResponse(resp);
  },
  async reject(proposalId, card) {
    resolveCard(card, null);
    try {
      const res = await api.reject(proposalId);
      resolveCard(card, res.message);
    } catch (error) {
      resolveCard(card, error.message);
    }
    state.highlights = emptyHighlights();
    await reloadWeek();
  },
  async dismiss(proposalId, card) {
    if (proposalId) await api.reject(proposalId).catch(() => null);
    resolveCard(card, S.dropped);
    state.highlights.proposalBlocks = [];
    await reloadWeek();
  },
  // The router accepts a template duration only together with the other missing field (TC14),
  // so when the deadline is missing too the user completes the sentence before sending.
  useSuggestion(needsDeadline) {
    if (needsDeadline) {
      cardHandlers.prefillComposer(S.useSuggestionPrefix, S.suggestionNeedsDeadline);
    } else {
      send(S.useSuggestionText);
    }
  },
  openManual(rows, note, focusField = null, proposalToDrop = null) {
    openManual(rows, note, focusField, proposalToDrop);
  },
  prefillComposer(text, hint = S.pickOtherTimeHint) {
    input.value = text;
    showView("chat");
    input.focus();
    input.setSelectionRange(text.length, text.length);
    toast(hint);
  },
};

// --------------------------------------------------------------------------------- manual form
function openManual(rows, note = "", focusField = null, proposalToDrop = null) {
  openManualForm({
    rows,
    note,
    focusField,
    onSubmit: async (tasks) => {
      if (proposalToDrop) await api.reject(proposalToDrop).catch(() => null);
      showView("chat");
      addUserMessage(tasks.map((t) => t.title).join("\n"), S.youForm);
      const resp = await withTyping(() => api.manual(tasks));
      if (resp) await handleResponse(resp);
    },
  });
}

// ------------------------------------------------------------------------------ task actions (E6)
async function runTaskAction(work) {
  const res = await withTyping(work);
  if (!res) return null;
  state.highlights = emptyHighlights();
  await reloadWeek();
  return res;
}

/** Cancels a task; if others depend on it, asks before cancelling the whole chain. */
async function cancelWithChain(task) {
  const first = await runTaskAction(() => api.cancel(task.task_id, false));
  if (!first) return null;
  if (!first.requires_confirmation) return first;
  const dependents = first.tasks.slice(1);
  const ok = await confirmDialog({
    title: S.confirmChainTitle,
    body: [h("p", {}, S.confirmChainBody(task.title, dependents.length)), h("ul", { class: "plain-list" }, dependents.map((t) => h("li", {}, t.title)))],
    okLabel: S.confirmChainYes,
  });
  if (!ok) {
    addToLog(noteCard("info", "info", S.cancel, S.keptUnchanged));
    return null;
  }
  return runTaskAction(() => api.cancel(task.task_id, true));
}

const taskHandlers = {
  async complete(task) {
    closeTaskDialog();
    const ok = await confirmDialog({ title: S.confirmCompleteTitle, body: S.confirmCompleteBody(task.title), okLabel: S.complete, danger: false });
    if (!ok) return;
    const res = await runTaskAction(() => api.complete(task.task_id));
    if (res) addToLog(noteCard("ok", "check-circle", S.complete, res.message));
  },
  async cancel(task) {
    closeTaskDialog();
    const ok = await confirmDialog({ title: S.confirmCancelTitle, body: S.confirmCancelBody(task.title), okLabel: S.cancel });
    if (!ok) return;
    const res = await cancelWithChain(task);
    if (res) addToLog(noteCard("ok", "x-circle", S.cancel, res.message));
  },
  async edit(task) {
    closeTaskDialog();
    const ok = await confirmDialog({ title: S.confirmEditTitle, body: S.confirmEditBody(task.title), okLabel: S.confirmEditYes });
    if (!ok) return;
    const res = await cancelWithChain(task);
    if (!res) return;
    addToLog(noteCard("info", "pencil", S.edit, res.message));
    openManual(taskRows([res.tasks[0]]), S.editNote(task.title));
  },
};

function closeTaskDialog() {
  const dialog = $("#task-dialog");
  if (dialog.open) dialog.close();
}

function openTaskDialog(taskId, block) {
  const task = state.view && state.view.tasks.find((t) => t.task_id === taskId);
  if (!task) return;
  $("#task-dialog-title").textContent = task.title;
  const body = clear($("#task-dialog-body"));
  append(body, taskDetails(task, block));
  if (task.status !== "COMPLETED" && task.status !== "CANCELLED") body.append(taskActions(task, taskHandlers));
  $("#task-dialog").showModal();
}

// ------------------------------------------------------------------------------------ calendar
async function reloadWeek() {
  if (!state.weekStart) resetWeekToNow();
  try {
    state.view = await api.week(state.weekStart);
  } catch (error) {
    clear($("#calendar")).append(h("p", { class: "empty", role: "alert" }, `${S.calendarError} ${error.message}`));
    return;
  }
  drawWeek();
}

function drawWeek() {
  if (!state.view) return;
  $("#week-label").textContent = weekLabel(state.view);
  renderCalendar($("#calendar"), $("#day-picker"), state.view, {
    now: referenceDate(),
    selectedDay: state.selectedDay,
    highlights: state.highlights,
    onBlockClick: openTaskDialog,
    onSelectDay: (i) => {
      state.selectedDay = i;
      drawWeek();
    },
  });
  renderTaskList($("#task-list"), state.view, state.highlights, taskHandlers);
}

function shiftWeek(days) {
  state.weekStart = toDateKey(addDays(parseLocal(state.weekStart), days));
  reloadWeek();
}

// --------------------------------------------------------------------------------- header + demo
function renderHeader() {
  const button = $("#demo-time-btn");
  if (state.demo.enabled) {
    const d = parseLocal(state.demo.value);
    $("#demo-time-label").textContent = S.demoTimeLabel(`${fmtDayShort(d)}/${d.getFullYear()} ${fmtTime(d)}`);
    button.classList.add("is-demo");
  } else {
    $("#demo-time-label").textContent = S.realTimeLabel;
    button.classList.remove("is-demo");
  }
  const health = state.health;
  const gemini = health && health.llm_mode === "gemini";
  $("#mode-label").textContent = health ? (gemini ? S.modeGemini : S.modeOffline) : "?";
  $("#mode-badge").title = gemini ? S.modeTitleGemini : S.modeTitleOffline;
  $("#mode-badge").className = `badge ${gemini ? "badge-info" : "badge-neutral"}`;
  $("#reset-btn").hidden = !(health && health.allow_demo_reset);
}

function wireDemoDialog() {
  const dialog = $("#demo-dialog");
  $("#demo-time-btn").addEventListener("click", () => {
    $("#demo-enabled").checked = state.demo.enabled;
    $("#demo-value").value = state.demo.value;
    $("#demo-value").disabled = !state.demo.enabled;
    dialog.showModal();
  });
  $("#demo-enabled").addEventListener("change", (e) => {
    $("#demo-value").disabled = !e.target.checked;
  });
  $("#demo-default").addEventListener("click", () => {
    $("#demo-enabled").checked = true;
    $("#demo-value").disabled = false;
    $("#demo-value").value = state.defaultDemo;
  });
  $("#demo-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = $("#demo-value").value || state.defaultDemo;
    state.demo = { enabled: $("#demo-enabled").checked, value: value.slice(0, 16) };
    saveDemo();
    dialog.close("saved");
    renderHeader();
    resetWeekToNow();
    reloadWeek();
    const d = referenceDate();
    toast(state.demo.enabled ? S.demoTimeLabel(`${fmtDateYear(d)} ${fmtTime(d)}`) : S.realTimeLabel);
  });
}

async function resetData() {
  const ok = await confirmDialog({ title: S.confirmResetTitle, body: S.confirmResetBody, okLabel: S.confirmResetYes });
  if (!ok) return;
  const res = await withTyping(() => api.reset());
  if (!res) return;
  setDraft(null);
  state.highlights = emptyHighlights();
  addToLog(noteCard("ok", "reset", S.confirmResetYes, S.resetDone));
  await reloadWeek();
}

// ---------------------------------------------------------------------------------- mobile tabs
function showView(view) {
  $(".layout").dataset.view = view;
  document.querySelectorAll(".view-tab").forEach((tab) => tab.setAttribute("aria-pressed", String(tab.dataset.view === view)));
}

// ---------------------------------------------------------------------------------------- init
async function init() {
  wireCloseButtons();
  initManualForm();
  wireDemoDialog();

  $("#composer").addEventListener("submit", (event) => {
    event.preventDefault();
    send(input.value);
  });
  input.addEventListener("keydown", (event) => {
    // isComposing: Vietnamese IMEs (Telex / VNI) use Enter while composing.
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send(input.value);
    }
  });
  $("#reply-cancel").addEventListener("click", async () => {
    await discardDraft();
    input.focus();
  });
  $("#manual-btn").addEventListener("click", () => openManual([], ""));
  $("#week-prev").addEventListener("click", () => shiftWeek(-7));
  $("#week-next").addEventListener("click", () => shiftWeek(7));
  $("#week-today").addEventListener("click", () => {
    resetWeekToNow();
    reloadWeek();
  });
  $("#reset-btn").addEventListener("click", resetData);
  document.querySelectorAll(".view-tab").forEach((tab) => tab.addEventListener("click", () => showView(tab.dataset.view)));

  try {
    state.health = await api.health();
  } catch (error) {
    addError(error);
  }
  loadDemo(state.health ? state.health.default_demo_now : null);
  renderHeader();
  welcome();
  resetWeekToNow();
  await reloadWeek();
}

init();
