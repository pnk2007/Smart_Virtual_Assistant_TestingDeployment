export interface ScheduledBlockItem {
  block_id: string;
  task_id: string;
  title: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  priority_score?: number;
  entry_type?: "academic_task" | "personal_commitment";
  locked?: boolean;
  group_id?: string | null;
  group_order?: number | null;
  recurrence_rule?: string | { frequency?: string } | null;
  series_id?: string | null;
}

export interface FixedSlotItem {
  event_id: string;
  title: string;
  category: string;
  start_time: string;
  end_time: string;
  source_provenance?: string;
}

export interface TaskRecord {
  task_id: string;
  title: string;
  estimated_minutes?: number | null;
  deadline?: string | null;
  importance?: number;
  priority_score?: number;
  dependencies?: string[];
  is_splittable?: boolean;
  status?: string;
  entry_type?: "academic_task" | "personal_commitment";
}

export interface WeekScheduleData {
  week_start: string;
  week_end: string;
  reference_now: string;
  fixed_slots: FixedSlotItem[];
  busy_slots: FixedSlotItem[];
  blocks: ScheduledBlockItem[];
  tasks: TaskRecord[];
}

export interface GreedyBlockItem {
  block_id: string;
  task_id: string;
  title: string;
  raw_title: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  priority_score: number;
}

export interface PriorityQueueEntry {
  task_id: string;
  title: string;
  importance: number;
  estimated_minutes: number;
  sessions_count: number;
  deadline: string | null;
  dependencies: string[];
  importance_term: number;
  effort_term: number;
  urgency_term: number;
  priority_score: number;
  anti_greedy_paced: boolean;
}

export interface DailyGreedyComparison {
  day: string;
  date: string;
  fixed_hours: number;
  greedy_study_hours: number;
  anti_greedy_study_hours: number;
  greedy_total_hours: number;
  anti_greedy_total_hours: number;
  daily_cap_hours: number;
}

export interface GreedyComparisonResponse {
  week_start: string;
  has_tasks: boolean;
  algorithm_params: {
    priority_threshold_x: number;
    days_horizon_y: number;
    daily_task_limit_z: number;
    break_buffer_minutes: number;
    daily_hard_cap_hours: number;
  };
  priority_queue?: PriorityQueueEntry[];
  greedy_blocks: GreedyBlockItem[];
  anti_greedy_blocks: ScheduledBlockItem[];
  daily_comparison: DailyGreedyComparison[];
  metrics: {
    peak_daily_greedy_hours: number;
    peak_daily_anti_greedy_hours: number;
    std_dev_greedy: number;
    std_dev_anti_greedy: number;
    variance_reduction_pct: number;
    burnout_days_greedy: number;
    burnout_days_anti_greedy: number;
    active_days_greedy: number;
    active_days_anti_greedy: number;
    recovery_breaks_minutes: number;
  };
}

export interface PipelineStepInfo {
  stage: string;
  detail: string;
  status: "done" | "warn";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  tone?: "ok" | "warn" | "error" | "commitment";
  badge?: string;
  pipeline?: PipelineStepInfo[];
  blocksCreated?: number;
  timestamp: number;
}

export interface TaskPoolItem {
  id: string;
  title: string;
  minutes: number;
  importance: number;
  urgent?: boolean;
}

export interface NoteBlock {
  id: string;
  type: "h1" | "h2" | "h3" | "p" | "bullet" | "number" | "todo" | "quote" | "divider";
  text: string;
  checked?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

export interface NotePage {
  id: string;
  title: string;
  updatedAt: number;
  blocks: NoteBlock[];
}

export interface NotificationItem {
  id: string;
  title: string;
  detail?: string;
  timestamp: number;
  read: boolean;
}
