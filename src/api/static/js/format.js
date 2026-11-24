// Date / duration formatting. The API returns naive ISO strings in Vietnam time
// ("2026-10-26T10:00:00"); they are parsed field by field so the browser's time zone never shifts them.

import { DAY_LONG, DAY_SHORT } from "./strings.js";

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;

export function parseLocal(text) {
  const m = ISO_RE.exec(text || "");
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
}

const pad = (n) => String(n).padStart(2, "0");

export function toLocalIso(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
}

export function toDateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Monday = 0 … Sunday = 6 */
export function weekdayIndex(date) {
  return (date.getDay() + 6) % 7;
}

export function mondayOf(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - weekdayIndex(d));
  return d;
}

export function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const fmtDate = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
export const fmtDateYear = (d) => `${fmtDate(d)}/${d.getFullYear()}`;
export const fmtDayShort = (d) => `${DAY_SHORT[weekdayIndex(d)]} ${fmtDate(d)}`;
export const fmtDayLong = (d) => `${DAY_LONG[weekdayIndex(d)]} ${fmtDate(d)}`;

/** "T3 27/10 · 14:00–16:00" */
export function fmtRange(startText, endText) {
  const s = parseLocal(startText);
  const e = parseLocal(endText);
  if (!s || !e) return "";
  return `${fmtDayShort(s)} · ${fmtTime(s)}–${fmtTime(e)}`;
}

/** "23:00 T6 30/10" */
export function fmtDeadline(text) {
  const d = parseLocal(text);
  return d ? `${fmtTime(d)} ${fmtDayShort(d)}` : "";
}

/** 90 -> "1 giờ 30 phút" (same wording as the router's _minutes_label) */
export function fmtMinutes(minutes) {
  if (minutes === null || minutes === undefined) return "";
  const total = Math.round(Number(minutes));
  const hours = Math.trunc(total / 60);
  const mins = Math.abs(total % 60);
  if (hours && mins) return `${hours} giờ ${mins} phút`;
  return hours ? `${hours} giờ` : `${mins} phút`;
}
