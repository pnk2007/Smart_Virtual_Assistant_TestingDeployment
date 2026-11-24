// Week calendar (07:00-23:00, same window as query_service) and the stored-task list with the
// E6 actions. Slot types differ by label and pattern, not by colour alone.

import { clear, h, icon } from "./dom.js";
import {
  addDays,
  fmtDate,
  fmtDayLong,
  fmtDayShort,
  fmtDeadline,
  fmtMinutes,
  fmtRange,
  fmtTime,
  parseLocal,
  toDateKey,
} from "./format.js";
import { DAY_SHORT, FIXED_CATEGORY, IMPORTANCE, S } from "./strings.js";

const START_HOUR = 7;
const END_HOUR = 23;
const MIN_EVENT_PX = 20;
const CLOSED = new Set(["COMPLETED", "CANCELLED"]);

function hourHeight() {
  const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hour-height"));
  return Number.isFinite(value) && value > 0 ? value : 48;
}

/** Interval partitioning so overlapping items sit side by side (greedy lanes per cluster). */
function layoutLanes(items) {
  items.sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster = [];
  let lanesEnd = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const lanes = Math.max(1, lanesEnd.length);
    cluster.forEach((item) => {
      item.lanes = lanes;
    });
    cluster = [];
    lanesEnd = [];
    clusterEnd = -Infinity;
  };
  for (const item of items) {
    if (cluster.length && item.start >= clusterEnd) flush();
    let lane = lanesEnd.findIndex((end) => end <= item.start);
    if (lane === -1) {
      lane = lanesEnd.length;
      lanesEnd.push(item.end);
    } else {
      lanesEnd[lane] = item.end;
    }
    item.lane = lane;
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  if (cluster.length) flush();
  return items;
}

/** Splits [start, end) into per-day segments clipped to 07:00-23:00 of each day of the week. */
function segments(start, end, days) {
  const out = [];
  days.forEach((day, index) => {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), START_HOUR);
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), END_HOUR);
    const s = Math.max(start, dayStart);
    const e = Math.min(end, dayEnd);
    if (e > s) out.push({ dayIndex: index, start: s, end: e, dayStart });
  });
  return out;
}

function collectItems(view, highlights, tasksById) {
  const items = [];
  for (const slot of view.fixed_slots) {
    items.push({
      kind: "fixed",
      start: parseLocal(slot.start_time),
      end: parseLocal(slot.end_time),
      title: slot.title,
      tag: S.fixedTag(FIXED_CATEGORY[slot.category] || slot.category, slot.location),
    });
  }
  for (const slot of view.busy_slots) {
    items.push({ kind: "busy", start: parseLocal(slot.start_time), end: parseLocal(slot.end_time), title: slot.title, tag: S.busyTag });
  }
  for (const block of view.blocks) {
    const task = tasksById.get(block.task_id);
    const tags = [];
    const classes = [];
    if (highlights.newBlockIds.has(block.block_id)) {
      tags.push(S.newTag);
      classes.push("is-new");
    }
    if (highlights.preemptedTaskIds.has(block.task_id)) {
      tags.push(S.preemptedTag);
      classes.push("is-moved");
    } else if (highlights.movedTaskIds.has(block.task_id)) {
      tags.push(S.movedTag);
      classes.push("is-moved");
    }
    if (task && CLOSED.has(task.status)) {
      tags.push(S.closedTag(task.status));
      classes.push("is-closed");
    }
    items.push({
      kind: "block",
      start: parseLocal(block.start_time),
      end: parseLocal(block.end_time),
      title: block.title,
      tag: tags.join(" · "),
      classes,
      taskId: block.task_id,
      block,
    });
  }
  for (const block of highlights.proposalBlocks) {
    items.push({ kind: "proposal", start: parseLocal(block.start_time), end: parseLocal(block.end_time), title: block.title, tag: S.proposalTag });
  }
  return items.filter((item) => item.start && item.end && item.end > item.start);
}

function eventElement(seg, item, pxPerHour, onBlockClick) {
  const top = ((seg.start - seg.dayStart) / 3600000) * pxPerHour;
  const height = Math.max(MIN_EVENT_PX, ((seg.end - seg.start) / 3600000) * pxPerHour);
  const timeText = `${fmtTime(item.start)}–${fmtTime(item.end)}`;
  const content = [
    h("span", { class: "ev-title" }, item.title),
    h("span", { class: "ev-time" }, timeText),
    item.tag ? h("span", { class: "ev-tag" }, item.tag) : null,
  ];
  const label = S.blockAria(item.title, `${fmtDayLong(item.start)} ${timeText}`, item.tag);
  const inner =
    item.kind === "block"
      ? h("button", { type: "button", class: "ev-inner", "aria-label": label, onclick: () => onBlockClick(item.taskId, item.block) }, content)
      : h("div", { class: "ev-inner", "aria-label": label, role: "img" }, content);
  return h(
    "li",
    {
      class: ["cal-event", `ev-${item.kind}`, ...(item.classes || [])].join(" "),
      style: {
        top: `${top}px`,
        height: `${height}px`,
        left: `${(seg.lane / seg.lanes) * 100}%`,
        width: `${100 / seg.lanes}%`,
      },
    },
    inner,
  );
}

/**
 * Renders the week grid.
 * opts: { now: Date, selectedDay: 0-6, highlights, onBlockClick(taskId, block), onSelectDay(i) }
 */
export function renderCalendar(container, dayPicker, view, opts) {
  const pxPerHour = hourHeight();
  const monday = parseLocal(view.week_start);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const todayKey = opts.now ? toDateKey(opts.now) : null;
  const tasksById = new Map(view.tasks.map((t) => [t.task_id, t]));

  // day picker (mobile)
  clear(dayPicker);
  days.forEach((day, i) =>
    dayPicker.append(
      h(
        "button",
        {
          type: "button",
          class: "day-btn",
          "aria-pressed": String(i === opts.selectedDay),
          "aria-label": fmtDayLong(day),
          onclick: () => opts.onSelectDay(i),
        },
        DAY_SHORT[i],
        h("br"),
        fmtDate(day),
      ),
    ),
  );

  const head = h(
    "div",
    { class: "cal-head", "aria-hidden": "true" },
    h("div", {}),
    days.map((day, i) =>
      h(
        "div",
        {
          class: ["cal-dayhead", toDateKey(day) === todayKey ? "is-today" : "", i === opts.selectedDay ? "is-selected" : ""].join(" ").trim(),
        },
        DAY_SHORT[i],
        h("strong", {}, fmtDate(day)),
      ),
    ),
  );

  const times = h("div", { class: "cal-times", "aria-hidden": "true" });
  for (let hour = START_HOUR + 1; hour < END_HOUR; hour += 1) {
    times.append(h("span", { class: "cal-time", style: { top: `${(hour - START_HOUR) * pxPerHour}px` } }, `${String(hour).padStart(2, "0")}:00`));
  }

  const columns = days.map((day, i) =>
    h("ul", {
      class: ["cal-day", i === opts.selectedDay ? "is-selected" : ""].join(" ").trim(),
      "aria-label": fmtDayLong(day),
    }),
  );

  const perDay = days.map(() => []);
  for (const item of collectItems(view, opts.highlights, tasksById)) {
    for (const seg of segments(item.start, item.end, days)) perDay[seg.dayIndex].push({ ...seg, item });
  }
  perDay.forEach((segs, i) => {
    layoutLanes(segs);
    segs.forEach((seg) => columns[i].append(eventElement(seg, seg.item, pxPerHour, opts.onBlockClick)));
  });

  if (opts.now) {
    const index = days.findIndex((d) => toDateKey(d) === todayKey);
    const hours = opts.now.getHours() + opts.now.getMinutes() / 60;
    if (index >= 0 && hours >= START_HOUR && hours <= END_HOUR) {
      columns[index].append(
        h("li", { class: "now-line", style: { top: `${(hours - START_HOUR) * pxPerHour}px` }, "aria-label": `${S.now}: ${fmtTime(opts.now)}` }),
      );
    }
  }

  clear(container).append(head, h("div", { class: "cal-body" }, times, columns));
}

export function weekLabel(view) {
  const monday = parseLocal(view.week_start);
  return S.weekLabel(fmtDayShort(monday), fmtDayShort(addDays(monday, 6)));
}

// ------------------------------------------------------------------------------------- task list
function taskMeta(task) {
  return S.taskMeta(
    task.deadline ? fmtDeadline(task.deadline) : "",
    task.estimated_minutes ? fmtMinutes(task.estimated_minutes) : "",
    IMPORTANCE[task.importance] || String(task.importance),
  );
}

export function taskActions(task, handlers) {
  return h(
    "div",
    { class: "task-actions" },
    h("button", { type: "button", class: "btn btn-ghost btn-sm", "aria-label": S.completeAria(task.title), onclick: () => handlers.complete(task) }, icon("check"), S.complete),
    h("button", { type: "button", class: "btn btn-ghost btn-sm", "aria-label": S.editAria(task.title), onclick: () => handlers.edit(task) }, icon("pencil"), S.edit),
    h("button", { type: "button", class: "btn btn-ghost btn-sm", "aria-label": S.cancelAria(task.title), onclick: () => handlers.cancel(task) }, icon("x"), S.cancel),
  );
}

export function renderTaskList(container, view, highlights, handlers) {
  clear(container);
  const open = view.tasks.filter((t) => !CLOSED.has(t.status));
  const closed = view.tasks.filter((t) => CLOSED.has(t.status));
  if (!view.tasks.length) {
    container.append(h("p", { class: "empty" }, S.noTasks));
    return;
  }
  const moved = (t) => highlights.movedTaskIds.has(t.task_id) || highlights.preemptedTaskIds.has(t.task_id);
  open.forEach((task) =>
    container.append(
      h(
        "div",
        { class: `task-row${moved(task) ? " is-highlight" : ""}`, dataset: { taskId: task.task_id } },
        h("div", { class: "task-main" }, h("div", { class: "task-title" }, task.title), h("div", { class: "task-meta" }, taskMeta(task))),
        taskActions(task, handlers),
      ),
    ),
  );
  if (closed.length) {
    container.append(
      h(
        "details",
        { class: "closed-tasks" },
        h("summary", {}, S.closedTasks(closed.length)),
        closed.map((task) =>
          h(
            "div",
            { class: "task-row" },
            h(
              "div",
              { class: "task-main" },
              h("div", { class: "task-title" }, task.title),
              h("div", { class: "task-meta" }, taskMeta(task)),
            ),
            h("span", { class: `badge ${task.status === "COMPLETED" ? "badge-success" : "badge-neutral"}` }, S.closedTag(task.status)),
          ),
        ),
      ),
    );
  }
}

export function taskDetails(task, block) {
  return [
    block ? h("p", {}, S.taskDialogBlock(fmtRange(block.start_time, block.end_time))) : null,
    h("p", { class: "task-meta" }, taskMeta(task)),
    CLOSED.has(task.status) ? h("span", { class: "badge badge-neutral" }, S.closedTag(task.status)) : null,
  ];
}
