// Thin client for /api/*. Every call that reaches the core sends reference_now (ADR-007 D4).

import { referenceNow } from "./state.js";
import { S } from "./strings.js";

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request(path, { method = "GET", body, query } = {}) {
  const url = new URL(path, window.location.origin);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== null && value !== undefined) url.searchParams.set(key, value);
  }
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(S.networkError, 0, null);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    let message = S.httpError(response.status);
    if (response.status === 422) message = S.invalidRequest;
    else if (data && typeof data.detail === "string") message = data.detail;
    throw new ApiError(message, response.status, data);
  }
  return data;
}

export const api = {
  health: () => request("/api/health"),
  chat: (message, draftId) =>
    request("/api/chat", { method: "POST", body: { message, draft_id: draftId || null, reference_now: referenceNow() } }),
  approve: (proposalId) =>
    request(`/api/proposals/${encodeURIComponent(proposalId)}/approve`, {
      method: "POST",
      body: { reference_now: referenceNow() },
    }),
  reject: (proposalId) => request(`/api/proposals/${encodeURIComponent(proposalId)}/reject`, { method: "POST" }),
  discardDraft: (draftId) => request(`/api/drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" }),
  manual: (tasks) => request("/api/tasks/manual", { method: "POST", body: { tasks, reference_now: referenceNow() } }),
  week: (weekStart) => request("/api/schedule/week", { query: { week_start: weekStart, reference_now: referenceNow() } }),
  complete: (taskId) =>
    request(`/api/tasks/${encodeURIComponent(taskId)}/complete`, {
      method: "POST",
      body: { reference_now: referenceNow() },
    }),
  cancel: (taskId, confirmCascade = false) =>
    request(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
      body: { reference_now: referenceNow(), confirm_cascade: confirmCascade },
    }),
  reset: () => request("/api/demo/reset", { method: "POST" }),
};
