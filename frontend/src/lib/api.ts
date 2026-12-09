import type {
  GreedyComparisonResponse,
  NotePage,
  WeekScheduleData,
} from "@/types";
import { toLocalDateTimeIso } from "@/lib/utils";

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getWeekSchedule(weekStart: string): Promise<WeekScheduleData> {
    const params = new URLSearchParams({
      week_start: weekStart,
      reference_now: toLocalDateTimeIso(),
    });
    return requestJson<WeekScheduleData>(`/api/schedule/week?${params.toString()}`);
  },

  getMonthSchedule(year: number, month: number): Promise<any> {
    const params = new URLSearchParams({
      year: String(year),
      month: String(month),
      reference_now: toLocalDateTimeIso(),
    });
    return requestJson<any>(`/api/schedule/month?${params.toString()}`);
  },

  compareGreedy(weekStart: string): Promise<GreedyComparisonResponse> {
    const params = new URLSearchParams({
      week_start: weekStart,
      reference_now: toLocalDateTimeIso(),
    });
    return requestJson<GreedyComparisonResponse>(
      `/api/schedule/compare-greedy?${params.toString()}`
    );
  },

  seedAntiGreedyDemo(weekStart: string): Promise<any> {
    return requestJson<any>("/api/schedule/seed-anti-greedy-demo", {
      method: "POST",
      body: JSON.stringify({
        week_start: weekStart,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  submitPrompt(
    userInput: string,
    language: "en" | "vi",
    draftId?: string | null
  ): Promise<any> {
    return requestJson<any>("/api/schedule", {
      method: "POST",
      body: JSON.stringify({
        user_input: userInput,
        language,
        draft_id: draftId || null,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  cancelClarification(draftId?: string | null): Promise<any> {
    if (draftId) {
      fetch(`/api/drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" }).catch(
        () => null
      );
    }
    return requestJson<any>("/api/clarify/cancel", { method: "POST" });
  },

  approveProposal(proposalId: string): Promise<any> {
    return requestJson<any>(`/api/proposals/${encodeURIComponent(proposalId)}/approve`, {
      method: "POST",
      body: JSON.stringify({ reference_now: toLocalDateTimeIso() }),
    });
  },

  rejectProposal(proposalId: string): Promise<any> {
    return requestJson<any>(`/api/proposals/${encodeURIComponent(proposalId)}/reject`, {
      method: "POST",
    });
  },

  resolveOverload(action: string, proposalId?: string | null): Promise<any> {
    return requestJson<any>("/api/overload/resolve", {
      method: "POST",
      body: JSON.stringify({
        action,
        proposal_id: proposalId || null,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  submitManualTask(payload: {
    title: string;
    estimated_minutes: number;
    importance: number;
    deadline: string;
  }): Promise<any> {
    return requestJson<any>("/api/manual", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  createBlock(payload: {
    title: string;
    date: string;
    start_time: string;
    duration_minutes: number;
    importance?: number;
    recurrence_rule?: string;
    recurrence_count?: number;
    auto_slot?: boolean;
    allow_overlap?: boolean;
  }): Promise<any> {
    return requestJson<any>("/api/block/create", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  updateBlock(payload: {
    block_id: string;
    task_id?: string;
    title: string;
    date: string;
    start_time: string;
    duration_minutes: number;
    recurrence_rule?: string;
    scope?: string;
    ripple_group?: boolean;
    allow_overlap?: boolean;
  }): Promise<any> {
    return requestJson<any>("/api/block/update", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  deleteBlock(payload: {
    block_id: string;
    task_id?: string;
    delete_mode?: string;
    group_id?: string | null;
    series_id?: string | null;
  }): Promise<any> {
    return requestJson<any>("/api/block/delete", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  pinBlock(payload: {
    block_id: string;
    task_id?: string;
    start_time: string;
    end_time: string;
    title: string;
  }): Promise<any> {
    return requestJson<any>("/api/block/pin", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  completeBlock(blockId: string, taskId?: string): Promise<any> {
    return requestJson<any>("/api/block/complete", {
      method: "POST",
      body: JSON.stringify({
        block_id: blockId,
        task_id: taskId,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  clearCompleted(): Promise<any> {
    return requestJson<any>("/api/tasks/clear-completed", { method: "POST" });
  },

  groupBlocks(
    action: "link" | "unlink",
    blockIds: string[],
    groupId?: string | null
  ): Promise<any> {
    return requestJson<any>("/api/block/group", {
      method: "POST",
      body: JSON.stringify({
        action,
        block_ids: blockIds,
        group_id: groupId || null,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  blockBusyTime(payload: {
    title: string;
    date: string;
    start_time: string;
    end_time: string;
  }): Promise<any> {
    return requestJson<any>("/api/busy", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        label: payload.title,
        day: payload.date,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  toggleFixedSlot(payload: {
    event_id: string;
    start_time: string;
    title: string;
  }): Promise<any> {
    return requestJson<any>("/api/fixed-slot/toggle", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  restoreFixedSlots(): Promise<any> {
    return requestJson<any>("/api/fixed-slot/restore", { method: "POST" });
  },

  restoreSnapshot(payload: {
    blocks: any[];
    busy_slots: any[];
    pinned_block_ids: string[];
    completed_block_ids: string[];
  }): Promise<any> {
    return requestJson<any>("/api/schedule/restore", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        reference_now: toLocalDateTimeIso(),
      }),
    });
  },

  getNotes(): Promise<{ notes: NotePage[] }> {
    return requestJson<{ notes: NotePage[] }>("/api/notes");
  },

  saveNotes(notes: NotePage[]): Promise<any> {
    return requestJson<any>("/api/notes", {
      method: "POST",
      body: JSON.stringify({ notes }),
    });
  },
};
