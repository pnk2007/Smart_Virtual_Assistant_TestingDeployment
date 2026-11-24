// Manual task form (UC11 fallback, overload options, editing). Only structure is checked here
// (a title, whole minutes); domain rules stay in the core and come back as a chat card.

import { $, clear, h, icon } from "./dom.js";
import { IMPORTANCE, S } from "./strings.js";

const MAX_ROWS = 10;
let rowCounter = 0;
let submitHandler = null;

function emptyRow() {
  return { title: "", estimated_minutes: null, deadline: "", importance: 3, is_splittable: true };
}

function field(id, label, control, help, errorId) {
  return h(
    "div",
    { class: `field${id.startsWith("title") ? " field-title" : ""}` },
    h("label", { for: id }, label),
    control,
    help ? h("p", { class: "field-help", id: `${id}-help` }, help) : null,
    h("p", { class: "field-error", id: errorId, hidden: true }),
  );
}

function rowElement(row) {
  rowCounter += 1;
  const n = rowCounter;
  const importance = h(
    "select",
    { id: `importance-${n}`, name: "importance" },
    [1, 2, 3, 4, 5].map((v) => h("option", { value: v, selected: Number(row.importance) === v }, `${v} – ${IMPORTANCE[v]}`)),
  );
  const fieldset = h(
    "fieldset",
    { class: "manual-row" },
    h("legend", {}),
    h(
      "div",
      { class: "manual-grid" },
      field(
        `title-${n}`,
        S.manualFieldTitle,
        h("input", { type: "text", id: `title-${n}`, name: "title", maxlength: 255, value: row.title || "", autocomplete: "off", "aria-describedby": `title-${n}-error` }),
        null,
        `title-${n}-error`,
      ),
      field(
        `minutes-${n}`,
        S.manualFieldMinutes,
        h("input", {
          type: "number",
          id: `minutes-${n}`,
          name: "estimated_minutes",
          inputmode: "numeric",
          step: 5,
          value: row.estimated_minutes ?? "",
          "aria-describedby": `minutes-${n}-help minutes-${n}-error`,
        }),
        S.manualMinutesHelp,
        `minutes-${n}-error`,
      ),
      field(
        `deadline-${n}`,
        S.manualFieldDeadline,
        h("input", { type: "datetime-local", id: `deadline-${n}`, name: "deadline", step: 60, value: row.deadline || "", "aria-describedby": `deadline-${n}-help` }),
        S.manualDeadlineHelp,
        `deadline-${n}-error`,
      ),
      field(`importance-${n}`, S.manualFieldImportance, importance, null, `importance-${n}-error`),
      h(
        "div",
        { class: "field field-inline" },
        h("input", { type: "checkbox", id: `split-${n}`, name: "is_splittable", checked: row.is_splittable !== false }),
        h("label", { for: `split-${n}` }, S.manualFieldSplittable),
      ),
    ),
    h(
      "div",
      { class: "manual-row-actions" },
      h(
        "button",
        { type: "button", class: "btn btn-ghost btn-sm", "data-remove-row": true, onclick: () => removeRow(fieldset) },
        icon("x"),
        S.manualRemoveRow,
      ),
    ),
  );
  return fieldset;
}

function rows() {
  return [...$("#manual-rows").querySelectorAll(".manual-row")];
}

function renumber() {
  const all = rows();
  all.forEach((row, i) => {
    row.querySelector("legend").textContent = S.manualRow(i + 1);
    row.querySelector("[data-remove-row]").hidden = all.length === 1;
  });
  $("#manual-add-row").disabled = all.length >= MAX_ROWS;
}

function removeRow(fieldset) {
  fieldset.remove();
  renumber();
  const first = rows()[0];
  if (first) first.querySelector("input").focus();
}

function setError(input, message) {
  const error = $(`#${input.id}-error`);
  input.setAttribute("aria-invalid", message ? "true" : "false");
  if (error) {
    error.textContent = message || "";
    error.hidden = !message;
  }
}

function collect() {
  const tasks = [];
  const invalid = [];
  for (const row of rows()) {
    const title = row.querySelector('[name="title"]');
    const minutes = row.querySelector('[name="estimated_minutes"]');
    const deadline = row.querySelector('[name="deadline"]');
    setError(title, title.value.trim() ? "" : S.manualTitleRequired);
    if (!title.value.trim()) invalid.push(title);
    const minutesText = minutes.value.trim();
    const minutesOk = minutesText === "" || /^-?\d+$/.test(minutesText);
    setError(minutes, minutesOk ? "" : S.manualMinutesInvalid);
    if (!minutesOk || minutes.validity.badInput) invalid.push(minutes);
    tasks.push({
      title: title.value.trim(),
      estimated_minutes: minutesText === "" ? null : parseInt(minutesText, 10),
      deadline: deadline.value ? `${deadline.value.slice(0, 16)}:00` : null,
      importance: Number(row.querySelector('[name="importance"]').value),
      is_splittable: row.querySelector('[name="is_splittable"]').checked,
    });
  }
  return { tasks, invalid };
}

export function initManualForm() {
  $("#manual-add-row").addEventListener("click", () => {
    if (rows().length >= MAX_ROWS) return;
    const row = rowElement(emptyRow());
    $("#manual-rows").append(row);
    renumber();
    row.querySelector("input").focus();
  });
  $("#manual-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const summary = $("#manual-error");
    const { tasks, invalid } = collect();
    if (invalid.length) {
      summary.textContent = S.manualErrorTitle(invalid.length);
      summary.hidden = false;
      invalid[0].focus();
      return;
    }
    summary.hidden = true;
    const handler = submitHandler;
    $("#manual-dialog").close("submitted");
    if (handler) await handler(tasks);
  });
}

/**
 * openManualForm({ rows, note, focusField, onSubmit(tasks) })
 * rows: [{ title, estimated_minutes, deadline ("YYYY-MM-DDTHH:MM"), importance, is_splittable }]
 */
export function openManualForm({ rows: prefill = [], note = "", focusField = null, onSubmit }) {
  submitHandler = onSubmit;
  const container = clear($("#manual-rows"));
  (prefill.length ? prefill : [emptyRow()]).slice(0, MAX_ROWS).forEach((row) => container.append(rowElement(row)));
  renumber();
  const noteEl = $("#manual-note");
  noteEl.textContent = note;
  noteEl.hidden = !note;
  $("#manual-error").hidden = true;
  $("#manual-dialog").showModal();
  const target = (focusField && container.querySelector(`[name="${focusField}"]`)) || container.querySelector("input");
  if (target) target.focus();
}
