// Client state. Only the demo-time switch is remembered (localStorage, per browser); the schedule
// itself always comes from the server.

import { mondayOf, parseLocal, toDateKey, weekdayIndex } from "./format.js";

const DEMO_KEY = "svas.demoTime.v1";
const FALLBACK_DEMO = "2026-10-26T08:00";

export const state = {
  health: null,
  demo: { enabled: true, value: FALLBACK_DEMO }, // value in <input type="datetime-local"> format
  defaultDemo: FALLBACK_DEMO,
  weekStart: null,          // "YYYY-MM-DD" (Monday)
  selectedDay: 0,           // mobile day view, Monday = 0
  draftId: null,            // pending clarification (UC06)
  view: null,               // last WeekView from the API
  busy: false,
  highlights: emptyHighlights(),
};

export function emptyHighlights() {
  return {
    newBlockIds: new Set(),
    movedTaskIds: new Set(),
    preemptedTaskIds: new Set(),
    proposalBlocks: [],
  };
}

export function loadDemo(defaultIso) {
  if (defaultIso) state.defaultDemo = defaultIso.slice(0, 16);
  state.demo = { enabled: true, value: state.defaultDemo };
  try {
    const saved = JSON.parse(window.localStorage.getItem(DEMO_KEY) || "null");
    if (saved && typeof saved.enabled === "boolean" && parseLocal(saved.value || "")) {
      state.demo = { enabled: saved.enabled, value: saved.value.slice(0, 16) };
    }
  } catch {
    /* private mode or blocked storage: keep the default */
  }
}

export function saveDemo() {
  try {
    window.localStorage.setItem(DEMO_KEY, JSON.stringify(state.demo));
  } catch {
    /* not persisted, still used for this page */
  }
}

/** Value sent as reference_now: demo time (naive, Vietnam) or the real instant in UTC. */
export function referenceNow() {
  return state.demo.enabled ? `${state.demo.value}:00` : new Date().toISOString();
}

/** Local Date used by the calendar ("now" line, current week). */
export function referenceDate() {
  return state.demo.enabled ? parseLocal(state.demo.value) : new Date();
}

export function resetWeekToNow() {
  const now = referenceDate();
  state.weekStart = toDateKey(mondayOf(now));
  state.selectedDay = weekdayIndex(now);
}
