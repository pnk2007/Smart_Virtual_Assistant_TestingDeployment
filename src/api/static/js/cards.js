// One renderer per OrchestratorResponse route / status (ADR-007 D10). Cards only display data and
// call the handlers passed in by app.js; they never talk to the API themselves.

import { h, icon } from "./dom.js";
import { fmtDeadline, fmtMinutes, fmtRange, parseLocal, fmtDayLong, fmtTime, fmtDate } from "./format.js";
import {
  DAY_LONG,
  ERROR_LABELS,
  FIELD_LABELS,
  IMPORTANCE,
  OVERLOAD_ACTIONS,
  PARSER_LABELS,
  PRIORITY,
  QUERY_TYPE,
  ROUTE_TITLES,
  S,
  TIME_RANGE,
} from "./strings.js";

const DAILY_CAP_MINUTES = 360;

/** TaskItem list -> rows of the manual form. */
export function taskRows(tasks) {
  return (tasks || [])
    .filter((t) => t && t.title)
    .map((t) => ({
      title: t.title,
      estimated_minutes: t.estimated_minutes ?? null,
      deadline: t.deadline ? t.deadline.slice(0, 16) : "",
      importance: t.importance ?? 3,
      is_splittable: t.is_splittable !== false,
    }));
}

// ---------------------------------------------------------------------------------- building blocks
function card(kind, iconName, title, ...children) {
  return h(
    "article",
    { class: `card card-${kind}`, "aria-label": title },
    h("div", { class: "card-head" }, icon(iconName), h("span", {}, title)),
    ...children,
  );
}

function messageEl(text) {
  return text ? h("p", { class: "card-message" }, text) : null;
}

function metaRow(resp) {
  const parser = resp.parser_used;
  return h(
    "div",
    { class: "card-meta" },
    h("span", {}, `${S.route}: `, h("code", { class: "code" }, resp.route)),
    parser
      ? h("span", {}, `${S.parser}: ${PARSER_LABELS[parser] || parser} `, h("code", { class: "code" }, parser))
      : null,
    resp.fallback_mode_active ? h("span", { class: "badge badge-warning" }, S.fallbackBadge) : null,
    resp.error_code && !resp.route.startsWith("REJECT_")
      ? h("span", {}, `${S.errorCode}: `, h("code", { class: "code" }, resp.error_code))
      : null,
  );
}

function blockList(blocks, title = S.blocksTitle) {
  if (!blocks || !blocks.length) return null;
  const sorted = [...blocks].sort((a, b) => a.start_time.localeCompare(b.start_time));
  return h(
    "div",
    {},
    h("p", { class: "card-sub" }, title),
    h(
      "ul",
      { class: "plain-list" },
      sorted.map((b) => h("li", {}, `${fmtRange(b.start_time, b.end_time)} — ${b.title}`)),
    ),
  );
}

function templateSources(matches) {
  if (!matches || !matches.length) return null;
  return h("ul", { class: "plain-list" }, matches.map((m) => h("li", {}, S.templateSource(m))));
}

function actions(...buttons) {
  return h("div", { class: "card-actions" }, ...buttons);
}

function button(kind, iconName, label, onclick, extra = {}) {
  return h("button", { type: "button", class: `btn btn-${kind} btn-sm`, onclick, ...extra }, icon(iconName), label);
}

/** Disables every button of a card and adds a status line (after approve / reject / choose). */
export function resolveCard(cardEl, text) {
  cardEl.querySelectorAll("button").forEach((b) => {
    b.disabled = true;
  });
  if (text) cardEl.append(h("p", { class: "card-meta", role: "status" }, icon("check-circle"), text));
}

// ---------------------------------------------------------------------------------------- per route
function okCard(resp) {
  const blocks = resp.schedule_result ? resp.schedule_result.scheduled_blocks : [];
  return card(
    "ok",
    "check-circle",
    ROUTE_TITLES[resp.route] || ROUTE_TITLES.SCHEDULE_EXECUTION,
    messageEl(resp.message),
    blockList(blocks),
    templateSources(resp.template_matches),
    metaRow(resp),
  );
}

function clarificationCard(resp, handlers) {
  const missing = resp.missing_fields || [];
  const suggestions = (resp.template_matches || []).map((m) =>
    h("p", { class: "suggestion" }, S.suggestionLine(m, fmtMinutes(m.estimated_minutes))),
  );
  const canUseSuggestion = Boolean(resp.draft_id && suggestions.length && missing.includes("estimated_minutes"));
  return card(
    "info",
    "info",
    ROUTE_TITLES.ASK_CLARIFICATION,
    messageEl(resp.message),
    missing.length
      ? h("p", { class: "card-meta" }, `${S.missingTitle}: `, missing.map((f) => h("span", { class: "badge badge-info" }, FIELD_LABELS[f] || f)))
      : null,
    suggestions.length ? h("div", {}, h("p", { class: "card-sub" }, S.suggestionTitle), suggestions) : null,
    missing.includes("time_window") ? h("p", { class: "card-meta" }, S.timeWindowHint) : null,
    resp.draft_id ? h("p", { class: "card-meta" }, S.replyingHint) : null,
    canUseSuggestion
      ? actions(
          missing.includes("deadline")
            ? button("ghost", "pencil", S.useSuggestionWithDeadline, () => handlers.useSuggestion(true))
            : button("ghost", "check", S.useSuggestion, () => handlers.useSuggestion(false)),
        )
      : null,
    metaRow(resp),
  );
}

function approvalCard(resp, handlers) {
  const tasks = resp.extracted_tasks || [];
  const blocks = resp.schedule_result ? resp.schedule_result.scheduled_blocks : [];
  let el;
  const approve = button("success", "check", S.approve, () => handlers.approve(resp.proposal_id, el));
  const reject = button("ghost", "x", S.reject, () => handlers.reject(resp.proposal_id, el));
  el = card(
    "info",
    "form",
    ROUTE_TITLES.DECOMPOSE_AND_SCHEDULE,
    messageEl(resp.message),
    h("p", { class: "card-sub" }, S.subtasksTitle),
    h(
      "ol",
      { class: "plain-list" },
      tasks.map((t) =>
        h("li", {}, `${t.title} — ${fmtMinutes(t.estimated_minutes)}${t.deadline ? ` (hạn ${fmtDeadline(t.deadline)})` : ""}`),
      ),
    ),
    blockList(blocks, S.previewTitle),
    actions(approve, reject),
    metaRow(resp),
  );
  return el;
}

function overloadMetrics(res, resp) {
  const items = [];
  const add = (label, value) => items.push(h("div", { class: "metric" }, h("dt", {}, label), h("dd", {}, value)));
  if (res.reason === "INSUFFICIENT_FREE_SLOTS") {
    add(S.metricRequired, S.hours(res.required_hours));
    add(S.metricAvailable, S.hours(res.available_free_hours));
    add(S.metricDeficit, S.hours(res.deficit_hours));
    if (res.deadline) add(S.metricDeadline, fmtDeadline(res.deadline));
    if (res.scheduled_hours !== undefined) add(S.metricTried, S.hours(res.scheduled_hours));
  } else if (res.reason === "DAILY_CAP") {
    add(S.metricSingleDay, S.hours(res.requested_single_day_hours));
    add(S.metricDailyCap, S.hours(res.daily_cap_hours));
  }
  const extra = [];
  if (resp.conflicting_fixed_event_ids && resp.conflicting_fixed_event_ids.length) {
    extra.push(
      h("p", { class: "card-meta" }, `${S.conflictsTitle}: `, resp.conflicting_fixed_event_ids.map((id) => h("code", { class: "code" }, id))),
    );
  }
  if (res.unplaced_task_ids && res.unplaced_task_ids.length) {
    extra.push(h("p", { class: "card-meta" }, `${S.unplacedTitle}: `, res.unplaced_task_ids.map((id) => h("code", { class: "code" }, id))));
  }
  if (resp.blocked_interval) extra.push(h("p", { class: "card-meta" }, S.blockedInterval(intervalText(resp.blocked_interval))));
  return [items.length ? h("dl", { class: "metrics" }, items) : null, ...extra];
}

function overloadOption(option, resp, handlers, getCard) {
  const spec = OVERLOAD_ACTIONS[option.action] || { button: S.yes };
  const rows = taskRows(resp.extracted_tasks);
  let control = null;
  let note = null;

  if (spec.unsupported) {
    control = h("button", { type: "button", class: "btn btn-ghost btn-sm", disabled: true, "aria-disabled": "true" }, spec.button);
    note = S.notSupported;
  } else if (option.action === "PARTIAL") {
    // The core offers B only together with a saved partial plan (proposal_id), see ADR-007 D11.
    control = button("success", "check", spec.button, () => handlers.approve(resp.proposal_id, getCard()));
  } else if (option.action === "PICK_OTHER_TIME") {
    control = button("ghost", "pencil", spec.button, () => handlers.prefillComposer(rows[0] ? `${rows[0].title} từ ` : ""));
    note = S.pickOtherTimeHint;
  } else if (option.action === "DROP_TASK") {
    control = button("ghost", "x", spec.button, () => handlers.dismiss(resp.proposal_id, getCard()));
    if (!rows.length) note = S.useEditHint;
  } else if (rows.length) {
    // EXTEND_DEADLINE, REDUCE_DURATION, SPLIT_ACROSS_DAYS, AUTO_PLACE: resubmit through the form.
    const adjusted = rows.map((r) => ({
      ...r,
      estimated_minutes: option.action === "REDUCE_DURATION" ? Math.min(r.estimated_minutes || DAILY_CAP_MINUTES, DAILY_CAP_MINUTES) : r.estimated_minutes,
      is_splittable: option.action === "SPLIT_ACROSS_DAYS" ? true : r.is_splittable,
    }));
    control = button("ghost", "form", spec.button, () =>
      handlers.openManual(adjusted, `${option.id}. ${option.label}`, option.action === "EXTEND_DEADLINE" ? "deadline" : null, resp.proposal_id),
    );
  } else {
    note = S.useEditHint;
  }

  return h(
    "li",
    { class: "option" },
    h("span", { class: "option-label" }, h("span", { class: "option-id" }, `${option.id}.`), option.label),
    control,
    note ? h("span", { class: "option-note" }, note) : null,
  );
}

function overloadCard(resp, handlers) {
  const res = resp.overload_resolution || {};
  let el;
  const getCard = () => el;
  const options = (res.options || []).map((o) => overloadOption(o, resp, handlers, getCard));
  el = card(
    "warning",
    "alert",
    ROUTE_TITLES.OVERLOAD_WARNING,
    messageEl(resp.message),
    overloadMetrics(res, resp),
    blockList(resp.schedule_result ? resp.schedule_result.scheduled_blocks : [], S.previewTitle),
    options.length ? h("div", {}, h("p", { class: "card-sub" }, S.optionsTitle), h("ul", { class: "options" }, options)) : null,
    resp.proposal_id ? actions(button("ghost", "x", S.dismissProposal, () => handlers.reject(resp.proposal_id, el))) : null,
    metaRow(resp),
  );
  return el;
}

function filterChips(flt) {
  if (!flt) return null;
  const chips = [];
  if (flt.query_type) chips.push(QUERY_TYPE[flt.query_type] || flt.query_type);
  if (flt.priority) chips.push(`Ưu tiên ${PRIORITY[flt.priority] || flt.priority}`);
  if (flt.status === "PENDING") chips.push("Chưa xong");
  if (flt.time_range) chips.push(TIME_RANGE[flt.time_range] || flt.time_range);
  if (flt.day_of_week) chips.push(DAY_LONG[flt.day_of_week - 2] || String(flt.day_of_week));
  return h("p", { class: "card-meta" }, `${S.filterTitle}: `, chips.map((c) => h("span", { class: "badge badge-info" }, c)));
}

function queryBody(result) {
  if (!result) return null;
  if (result.query_type === "TASK_LIST") {
    if (!result.tasks.length) return null;
    return h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        { class: "data-table" },
        h("caption", {}, QUERY_TYPE.TASK_LIST),
        h(
          "thead",
          {},
          h("tr", {}, [S.colTask, S.colPriority, S.colDeadline, S.colRemaining, S.colNext].map((c) => h("th", { scope: "col" }, c))),
        ),
        h(
          "tbody",
          {},
          result.tasks.map((t) =>
            h(
              "tr",
              {},
              h("td", {}, t.title),
              h("td", {}, IMPORTANCE[t.importance] || String(t.importance)),
              h("td", {}, t.deadline ? fmtDeadline(t.deadline) : "—"),
              h("td", {}, fmtMinutes(t.remaining_minutes)),
              h("td", {}, t.next_block ? fmtDeadline(t.next_block) : "—"),
            ),
          ),
        ),
      ),
      h("p", { class: "card-meta" }, S.remainingTotal(fmtMinutes(result.remaining_minutes))),
    );
  }
  if (result.query_type === "FREE_SLOTS") {
    const day = parseLocal(result.date);
    return h(
      "div",
      {},
      h("p", { class: "card-sub" }, S.freeOn(day ? fmtDayLong(day) : result.date)),
      result.free_slots.length
        ? h("ul", { class: "slot-chips" }, result.free_slots.map((s) => h("li", { class: "slot-chip" }, `${s.start}–${s.end}`)))
        : null,
      h("p", { class: "card-meta" }, S.capLeft(fmtMinutes(result.study_minutes_left_under_cap))),
    );
  }
  if (result.query_type === "WORKLOAD_SUMMARY") {
    const near = new Set(result.near_cap_days || []);
    return h(
      "div",
      {},
      h(
        "ul",
        { class: "bars", "aria-label": QUERY_TYPE.WORKLOAD_SUMMARY },
        result.days.map((d) => {
          const pct = Math.min(100, Math.round((d.minutes / DAILY_CAP_MINUTES) * 100));
          const tags = [d.date === result.peak_day ? S.peakDay : null, near.has(d.day) ? S.nearCap : null].filter(Boolean);
          return h(
            "li",
            { class: `bar-row${near.has(d.day) ? " is-near-cap" : ""}` },
            h("span", {}, d.day),
            h("span", { class: "bar-track", "aria-hidden": "true" }, h("span", { class: "bar-fill", style: { width: `${pct}%`, display: "block" } })),
            h("span", {}, `${fmtMinutes(d.minutes)}${tags.length ? ` · ${tags.join(", ")}` : ""}`),
          );
        }),
      ),
      h("p", { class: "card-meta" }, S.totalScheduled(fmtMinutes(result.total_minutes))),
    );
  }
  return null;
}

function queryCard(resp) {
  return card("info", "calendar", ROUTE_TITLES.QUERY_SCHEDULE, messageEl(resp.message), filterChips(resp.query_filter), queryBody(resp.query_result), metaRow(resp));
}

function intervalText(interval) {
  const s = parseLocal(interval.start);
  const e = parseLocal(interval.end);
  return s && e ? `${fmtTime(s)}–${fmtTime(e)} ${fmtDate(s)}` : `${interval.start} – ${interval.end}`;
}

function reoptimizeCard(resp) {
  const titles = Object.fromEntries((resp.extracted_tasks || []).map((t) => [t.task_id, t.title]));
  const names = (ids) => ids.map((id) => titles[id] || id).join(", ");
  return card(
    "ok",
    "move",
    ROUTE_TITLES.REOPTIMIZE_SCHEDULE,
    messageEl(resp.message),
    resp.blocked_interval ? h("p", { class: "card-meta" }, S.blockedInterval(intervalText(resp.blocked_interval))) : null,
    resp.preempted_task_ids.length
      ? h("p", {}, h("span", { class: "badge badge-warning" }, S.preemptedTitle), " ", names(resp.preempted_task_ids))
      : null,
    resp.rescheduled_task_ids.length
      ? h("p", {}, h("span", { class: "badge badge-success" }, S.movedTitle), " ", names(resp.rescheduled_task_ids))
      : null,
    blockList(resp.schedule_result ? resp.schedule_result.scheduled_blocks : [], S.newBlocksTitle),
    metaRow(resp),
  );
}

function rejectCard(resp) {
  const codes = resp.validation_errors && resp.validation_errors.length ? resp.validation_errors : resp.error_code ? [resp.error_code] : [];
  return h(
    "div",
    { role: "alert" },
    card(
      "danger",
      resp.route === "REJECT_OUT_OF_SCOPE" ? "ban" : "x-circle",
      ROUTE_TITLES[resp.route] || ROUTE_TITLES.REJECT_INVALID_INPUT,
      messageEl(resp.message),
      codes.length
        ? h(
            "div",
            {},
            h("p", { class: "card-sub" }, S.validationTitle),
            h("ul", { class: "plain-list" }, codes.map((c) => h("li", {}, h("code", { class: "code" }, c), " ", ERROR_LABELS[c] || ""))),
          )
        : null,
      metaRow(resp),
    ),
  );
}

function fallbackCard(resp, handlers) {
  return card(
    "warning",
    "form",
    ROUTE_TITLES.FALLBACK_MANUAL_MODE,
    messageEl(resp.message),
    resp.error_code ? h("p", { class: "card-meta" }, h("code", { class: "code" }, resp.error_code), " ", ERROR_LABELS[resp.error_code] || "") : null,
    actions(button("primary", "form", S.openManual, () => handlers.openManual(taskRows(resp.extracted_tasks), S.fallbackNote))),
    metaRow(resp),
  );
}

/** Entry point: OrchestratorResponse -> card element. */
export function renderResponse(resp, handlers) {
  if (resp.route === "REJECT_INVALID_INPUT" || resp.route === "REJECT_OUT_OF_SCOPE") return rejectCard(resp);
  if (resp.route === "FALLBACK_MANUAL_MODE") return fallbackCard(resp, handlers);
  if (resp.route === "ASK_CLARIFICATION") return clarificationCard(resp, handlers);
  if (resp.status === "PENDING_APPROVAL") return approvalCard(resp, handlers);
  if (resp.route === "OVERLOAD_WARNING") return overloadCard(resp, handlers);
  if (resp.route === "QUERY_SCHEDULE") return queryCard(resp);
  if (resp.route === "REOPTIMIZE_SCHEDULE") return reoptimizeCard(resp);
  return okCard(resp);
}

/** Plain note card for actions that do not return an OrchestratorResponse (complete, cancel …). */
export function noteCard(kind, iconName, title, text) {
  return card(kind, iconName, title, messageEl(text));
}
