import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2 } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { TopHeaderBar, type WorkspaceTab } from "@/components/TopHeaderBar";
import {
  LeftCommandSidebar,
  type FeedVisibility,
} from "@/components/LeftCommandSidebar";
import {
  CalendarWorkspace,
  type CalendarViewType,
} from "@/components/CalendarWorkspace";
import { NotesWorkspace } from "@/components/NotesWorkspace";
import { StatsWorkspace } from "@/components/StatsWorkspace";
import { SettingsWorkspace } from "@/components/SettingsWorkspace";
import { PipFocusHud, type FocusHudState } from "@/components/PipFocusHud";
import { api } from "@/lib/api";
import {
  addDaysIso,
  formatTimeRange,
  getMondayIso,
  toLocalDateIso,
} from "@/lib/utils";
import type {
  ChatMessage,
  FixedSlotItem,
  GreedyComparisonResponse,
  NotePage,
  NotificationItem,
  ScheduledBlockItem,
  TaskPoolItem,
  WeekScheduleData,
} from "@/types";

const DEFAULT_POOL: TaskPoolItem[] = [
  {
    id: "POOL_01",
    title: "Review OOP Lecture Slides",
    minutes: 45,
    importance: 3,
  },
  {
    id: "POOL_02",
    title: "Read Chapter 4 of DSA Textbook",
    minutes: 60,
    importance: 3,
  },
  {
    id: "POOL_03",
    title: "Buy Weekly Groceries",
    minutes: 30,
    importance: 2,
  },
  {
    id: "POOL_04",
    title: "Evening Gym Workout",
    minutes: 60,
    importance: 4,
    urgent: true,
  },
];

const DEFAULT_NOTES: NotePage[] = [
  {
    id: "NOTE_01",
    title: "Data Structures & Algorithms — Midterm Review",
    updatedAt: Date.now() - 180000,
    blocks: [
      { id: "NB_1", type: "h1", text: "Trees, Heaps & Graph Traversals" },
      {
        id: "NB_2",
        type: "quote",
        text: "Focus on Kahn's Topological Sort and Max-Heap priority queue proofs before Friday's lab.",
      },
      {
        id: "NB_3",
        type: "todo",
        text: "Implement AVL tree rotations and balance factor checks",
        checked: true,
      },
      {
        id: "NB_4",
        type: "todo",
        text: "Practice Dijkstra and Bellman-Ford shortest path problems (90m)",
        checked: false,
      },
      { id: "NB_5", type: "h2", text: "Key Complexity Summary" },
      {
        id: "NB_6",
        type: "bullet",
        text: "Binary Max-Heap insert / extract-max: O(log N)",
      },
      {
        id: "NB_7",
        type: "bullet",
        text: "Kahn's DAG Topological Sort: O(V + E)",
      },
    ],
  },
  {
    id: "NOTE_02",
    title: "Calculus II & Linear Algebra Problem Set",
    updatedAt: Date.now() - 3600000,
    blocks: [
      {
        id: "NB_21",
        type: "h1",
        text: "Eigenvalues, Orthogonality & Series Convergence",
      },
      {
        id: "NB_22",
        type: "number",
        text: "Complete Gram-Schmidt orthogonalization exercises 4.1 - 4.8",
      },
      {
        id: "NB_23",
        type: "number",
        text: "Verify Taylor series remainder bounds for midterm practice",
      },
    ],
  },
];

interface HistorySnapshot {
  kind: "schedule" | "notes";
  label: string;
  blocks: any[];
  busy_slots: any[];
  pinned_ids: string[];
  completed_ids: string[];
  task_pool: TaskPoolItem[];
  notes: NotePage[];
}

interface ToastItem {
  id: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

function playTwoToneChime() {
  try {
    const AudioCtx =
      window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(587.33, now);
    gain1.gain.setValueAtTime(0.08, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.24);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(880, now + 0.14);
    gain2.gain.setValueAtTime(0.09, now + 0.14);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.14);
    osc2.stop(now + 0.52);
  } catch {
    // ignore browser autoplay restriction
  }
}

export function App() {
  const nowInit = new Date();

  // Preferences & Layout State
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("calendar");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sidebarCollapsed") === "true";
    } catch {
      return false;
    }
  });
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("appa_theme_v12");
      return saved === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  const [language, setLanguage] = useState<"en" | "vi">(() => {
    try {
      return localStorage.getItem("appa_language_v11") === "vi" ? "vi" : "en";
    } catch {
      return "en";
    }
  });
  const [fontScale, setFontScale] = useState<number>(() => {
    try {
      return Number(localStorage.getItem("appa_font_scale_v11")) || 1;
    } catch {
      return 1;
    }
  });
  const [slotZoomPx, setSlotZoomPx] = useState<number>(28);
  const [weeklyGoalHours, setWeeklyGoalHours] = useState<number>(15.0);
  const [leadMinutes, setLeadMinutes] = useState<number>(10);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Calendar Period & Data State
  const [viewType, setViewType] = useState<CalendarViewType>("timeGridWeek");
  const [weekStart, setWeekStart] = useState<string>(() =>
    getMondayIso(nowInit)
  );
  const [monthCursor, setMonthCursor] = useState<{
    year: number;
    month: number;
  }>({
    year: nowInit.getFullYear(),
    month: nowInit.getMonth() + 1,
  });
  const [weekData, setWeekData] = useState<WeekScheduleData | null>(null);
  const [monthData, setMonthData] = useState<any | null>(null);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set());
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [hiddenFixedCount, setHiddenFixedCount] = useState<number>(0);

  // Greedy vs. Anti-Greedy Comparison State
  const [compareGreedyOpen, setCompareGreedyOpen] = useState<boolean>(false);
  const [greedyData, setGreedyData] =
    useState<GreedyComparisonResponse | null>(null);
  const [greedyLoading, setGreedyLoading] = useState<boolean>(false);
  const [seedingDemo, setSeedingDemo] = useState<boolean>(false);

  // Chat & NLU Workflow State
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: "INIT",
      role: "assistant",
      badge: "READY",
      tone: "ok",
      text: "Ready to plan your week. Ask me to schedule exam prep, daily habits, or toggle 'Compare: Greedy vs. Anti-Greedy' to inspect solver pacing.",
      timestamp: Date.now(),
    },
  ]);
  const [isThinking, setIsThinking] = useState<boolean>(false);
  const [calloutResponse, setCalloutResponse] = useState<any | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null);

  // Task Pool, Feeds, Notes, Notifications, Toasts
  const [taskPool, setTaskPool] = useState<TaskPoolItem[]>(DEFAULT_POOL);
  const [feedVisibility, setFeedVisibility] = useState<FeedVisibility>({
    fixed: true,
    study: true,
    coding: true,
    personal: true,
  });
  const [notes, setNotes] = useState<NotePage[]>(DEFAULT_NOTES);
  const [activeNoteId, setActiveNoteId] = useState<string>(DEFAULT_NOTES[0].id);
  const [notifications, setNotifications] = useState<NotificationItem[]>([
    {
      id: "N_INIT",
      title: "Workspace Ready · 0 Conflicts",
      detail: "Anti-Greedy + DAG solver connected to SQLite store",
      timestamp: Date.now(),
      read: false,
    },
  ]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Block Busy Time Modal State
  const [busyModalOpen, setBusyModalOpen] = useState<boolean>(false);
  const [busyTitle, setBusyTitle] = useState("Personal Appointment");
  const [busyDate, setBusyDate] = useState(toLocalDateIso());
  const [busyStart, setBusyStart] = useState("14:00");
  const [busyEnd, setBusyEnd] = useState("16:00");

  // PiP Focus Timer State
  const [focus, setFocus] = useState<FocusHudState>({
    active: false,
    running: false,
    taskTitle: "Study Session",
    totalSeconds: 1500,
    remainingSeconds: 1500,
  });

  // Undo / Redo Stacks (max 30 snapshots)
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);
  const lastNoteSnapRef = useRef<number>(0);

  // Apply Theme, Language, Font Scale, and Sidebar Persistence
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("appa_theme_v12", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language;
    try {
      localStorage.setItem("appa_language_v11", language);
    } catch {
      // ignore
    }
  }, [language]);

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--font-scale",
      String(fontScale)
    );
    try {
      localStorage.setItem("appa_font_scale_v11", String(fontScale));
    } catch {
      // ignore
    }
  }, [fontScale]);

  useEffect(() => {
    try {
      localStorage.setItem(
        "sidebarCollapsed",
        sidebarCollapsed ? "true" : "false"
      );
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  const showToast = useCallback(
    (
      message: string,
      opts?: {
        detail?: string;
        log?: boolean;
        actionLabel?: string;
        onAction?: () => void;
      }
    ) => {
      const id = `T_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      setToasts((prev) => [
        ...prev,
        {
          id,
          message,
          actionLabel: opts?.actionLabel,
          onAction: opts?.onAction,
        },
      ]);
      if (opts?.log !== false) {
        setNotifications((prev) =>
          [
            {
              id: `N_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              title: message,
              detail: opts?.detail,
              timestamp: Date.now(),
              read: false,
            },
            ...prev,
          ].slice(0, 35)
        );
      }
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4600);
    },
    []
  );

  // Load Week / Month / Greedy Comparison Data
  const refreshSchedule = useCallback(
    async (targetWeek = weekStart) => {
      try {
        const wData = await api.getWeekSchedule(targetWeek);
        setWeekData(wData);
        if (viewType === "dayGridMonth") {
          const mData = await api.getMonthSchedule(
            monthCursor.year,
            monthCursor.month
          );
          setMonthData(mData);
        }
        if (compareGreedyOpen || activeTab === "stats") {
          setGreedyLoading(true);
          const gData = await api.compareGreedy(targetWeek);
          setGreedyData(gData);
          setGreedyLoading(false);
        }
      } catch (err: any) {
        setGreedyLoading(false);
        showToast(err.message || "Could not load schedule", { log: false });
      }
    },
    [weekStart, viewType, monthCursor, compareGreedyOpen, activeTab, showToast]
  );

  useEffect(() => {
    refreshSchedule(weekStart);
  }, [refreshSchedule, weekStart]);

  // Initial sync of Notes from backend
  useEffect(() => {
    api
      .getNotes()
      .then((res) => {
        if (Array.isArray(res.notes) && res.notes.length > 0) {
          setNotes(res.notes);
          setActiveNoteId(res.notes[0].id);
        }
      })
      .catch(() => null);
  }, []);

  // PiP Focus Timer Interval
  useEffect(() => {
    if (!focus.active || !focus.running) return;
    const id = setInterval(() => {
      setFocus((prev) => {
        if (prev.remainingSeconds <= 1) {
          if (soundEnabled) playTwoToneChime();
          showToast(`Focus session completed: ${prev.taskTitle}`);
          return { ...prev, running: false, remainingSeconds: 0 };
        }
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [focus.active, focus.running, soundEnabled, showToast]);

  // Snapshot helpers for Global Undo / Redo
  const captureSnapshot = useCallback(
    (label: string, kind: "schedule" | "notes" = "schedule"): HistorySnapshot => ({
      kind,
      label,
      blocks: (weekData?.blocks || []).map((b) => ({ ...b })),
      busy_slots: (weekData?.busy_slots || []).map((s) => ({ ...s })),
      pinned_ids: Array.from(pinnedIds),
      completed_ids: Array.from(completedIds),
      task_pool: taskPool.map((t) => ({ ...t })),
      notes: JSON.parse(JSON.stringify(notes)),
    }),
    [weekData, pinnedIds, completedIds, taskPool, notes]
  );

  const pushUndo = useCallback(
    (label: string, kind: "schedule" | "notes" = "schedule") => {
      const snap = captureSnapshot(label, kind);
      setUndoStack((prev) => [...prev.slice(-29), snap]);
      setRedoStack([]);
    },
    [captureSnapshot]
  );

  const applySnapshot = useCallback(
    async (snap: HistorySnapshot) => {
      setNotes(snap.notes);
      api.saveNotes(snap.notes).catch(() => null);
      if (snap.kind === "schedule") {
        await api.restoreSnapshot({
          blocks: snap.blocks,
          busy_slots: snap.busy_slots,
          pinned_block_ids: snap.pinned_ids,
          completed_block_ids: snap.completed_ids,
        });
        setPinnedIds(new Set(snap.pinned_ids));
        setCompletedIds(new Set(snap.completed_ids));
        setTaskPool(snap.task_pool);
        await refreshSchedule(weekStart);
      }
    },
    [refreshSchedule, weekStart]
  );

  const handleUndo = useCallback(async () => {
    if (undoStack.length === 0) return;
    const target = undoStack[undoStack.length - 1];
    const current = captureSnapshot(target.label, target.kind);
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-29), current]);
    await applySnapshot(target);
    showToast(`Undid: ${target.label}`, { log: false });
  }, [undoStack, captureSnapshot, applySnapshot, showToast]);

  const handleRedo = useCallback(async () => {
    if (redoStack.length === 0) return;
    const target = redoStack[redoStack.length - 1];
    const current = captureSnapshot(target.label, target.kind);
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-29), current]);
    await applySnapshot(target);
    showToast(`Redid: ${target.label}`, { log: false });
  }, [redoStack, captureSnapshot, applySnapshot, showToast]);

  // Global Keyboard Shortcuts: Ctrl+\ Sidebar, Ctrl+Z Undo, Ctrl+Y Redo, W/M/A Views
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      const inInput =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "\\") {
        e.preventDefault();
        if (activeTab !== "calendar") {
          setActiveTab("calendar");
          setSidebarCollapsed(false);
        } else {
          setSidebarCollapsed((v) => !v);
        }
        return;
      }

      if (!inInput && (e.ctrlKey || e.metaKey) && !e.altKey) {
        if ((e.key === "z" || e.key === "Z") && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (
          e.key === "y" ||
          e.key === "Y" ||
          ((e.key === "z" || e.key === "Z") && e.shiftKey)
        ) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (
        !inInput &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        activeTab === "calendar"
      ) {
        if (e.key === "w" || e.key === "W") {
          e.preventDefault();
          setViewType("timeGridWeek");
        } else if (e.key === "m" || e.key === "M") {
          e.preventDefault();
          setViewType("dayGridMonth");
        } else if (e.key === "a" || e.key === "A") {
          e.preventDefault();
          setViewType("listWeek");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, handleUndo, handleRedo]);

  // Handle OrchestratorResponse from AI Chat / Clarification / Overload / Approval
  const handleOrchestratorResponse = useCallback(
    async (resp: any) => {
      setActiveDraftId(resp.draft_id || null);
      setActiveProposalId(resp.proposal_id || null);

      const blocks: ScheduledBlockItem[] =
        resp.schedule_result?.scheduled_blocks || [];

      if (resp.status === "OK") {
        setCalloutResponse(null);
        let nextWeek = weekStart;
        if (blocks.length > 0) {
          const earliestIso = [...blocks]
            .map((b) => b.start_time)
            .sort()[0];
          const mon = getMondayIso(new Date(earliestIso));
          if (mon !== weekStart) {
            nextWeek = mon;
            setWeekStart(mon);
          }
        }
        const isCommitment =
          blocks.length > 0 &&
          blocks.every((b) => b.entry_type === "personal_commitment");
        const slotSummary =
          blocks.length > 0
            ? ` → ${blocks
                .slice(0, 4)
                .map(
                  (b) =>
                    `${b.start_time.slice(5, 10)} ${formatTimeRange(
                      b.start_time,
                      b.end_time
                    )}`
                )
                .join("; ")}${blocks.length > 4 ? ` (+${blocks.length - 4} more)` : ""}`
            : "";
        setChatMessages((prev) => [
          ...prev,
          {
            id: `M_${Date.now()}`,
            role: "assistant",
            tone: isCommitment ? "commitment" : "ok",
            badge: isCommitment ? "COMMITMENT" : "SCHEDULED",
            text: `${resp.message || "Schedule updated."}${slotSummary}`,
            timestamp: Date.now(),
          },
        ]);
        showToast(resp.message || "Schedule updated");
        await refreshSchedule(nextWeek);
        return;
      }

      if (resp.status === "QUERY_RESULT") {
        setCalloutResponse(null);
        setChatMessages((prev) => [
          ...prev,
          {
            id: `M_${Date.now()}`,
            role: "assistant",
            tone: "ok",
            badge: "QUERY",
            text: resp.message || "Here is your schedule summary.",
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      setCalloutResponse(resp);
      setChatMessages((prev) => [
        ...prev,
        {
          id: `M_${Date.now()}`,
          role: "assistant",
          tone: resp.status === "REJECTED" ? "error" : "warn",
          badge: resp.status,
          text: resp.message || "Additional input required.",
          timestamp: Date.now(),
        },
      ]);
    },
    [weekStart, refreshSchedule, showToast]
  );

  const handleSendPrompt = async (text: string, draftId?: string | null) => {
    pushUndo(`AI Schedule '${text.slice(0, 20)}'`);
    setChatMessages((prev) => [
      ...prev,
      {
        id: `U_${Date.now()}`,
        role: "user",
        text,
        timestamp: Date.now(),
      },
    ]);
    setIsThinking(true);
    try {
      const resp = await api.submitPrompt(text, language, draftId);
      await handleOrchestratorResponse(resp);
    } catch (err: any) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `E_${Date.now()}`,
          role: "assistant",
          tone: "error",
          badge: "ERROR",
          text: err.message || "Could not process schedule prompt.",
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsThinking(false);
    }
  };

  // Seed 4-Course Anti-Greedy Exam Week Demo
  const handleSeedGreedyDemo = async () => {
    pushUndo("Load 4-Course Exam Week Demo");
    setSeedingDemo(true);
    try {
      const res = await api.seedAntiGreedyDemo(weekStart);
      setCompareGreedyOpen(true);
      await refreshSchedule(weekStart);
      const gData = await api.compareGreedy(weekStart);
      setGreedyData(gData);
      showToast(
        res.message ||
          "Loaded 4-course exam week with Anti-Greedy spacing & DAG order"
      );
    } catch (err: any) {
      showToast(err.message || "Could not seed demo week", { log: false });
    } finally {
      setSeedingDemo(false);
    }
  };

  // Export .ics
  const handleExportIcs = () => {
    const blocks = weekData?.blocks || [];
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Academic Personal Productivity Assistant//EN",
    ];
    for (const b of blocks) {
      const dtStart = b.start_time.replace(/[-:]/g, "").slice(0, 15);
      const dtEnd = b.end_time.replace(/[-:]/g, "").slice(0, 15);
      lines.push(
        "BEGIN:VEVENT",
        `UID:${b.block_id}@academic-productivity-assistant.local`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `SUMMARY:${b.title}`,
        "END:VEVENT"
      );
    }
    lines.push("END:VCALENDAR");
    const blob = new Blob([lines.join("\r\n")], {
      type: "text/calendar;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "academic_schedule.ics";
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported academic_schedule.ics (${blocks.length} sessions)`);
  };

  return (
    <TooltipProvider delayDuration={180}>
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        {/* Global Top Header Bar */}
        <TopHeaderBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => {
            if (activeTab !== "calendar") {
              setActiveTab("calendar");
              setSidebarCollapsed(false);
            } else {
              setSidebarCollapsed((v) => !v);
            }
          }}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          undoLabel={undoStack[undoStack.length - 1]?.label}
          redoLabel={redoStack[redoStack.length - 1]?.label}
          onUndo={handleUndo}
          onRedo={handleRedo}
          theme={theme}
          onToggleTheme={() =>
            setTheme((t) => (t === "dark" ? "light" : "dark"))
          }
          language={language}
          onOpenBusyModal={() => setBusyModalOpen(true)}
          onExportIcs={handleExportIcs}
          notifications={notifications}
          onMarkAllNotificationsRead={() =>
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
          }
          onClearNotifications={() => setNotifications([])}
          leadMinutes={leadMinutes}
          onChangeLeadMinutes={setLeadMinutes}
          soundEnabled={soundEnabled}
          onChangeSoundEnabled={setSoundEnabled}
          onTestAlert={() => {
            playTwoToneChime();
            showToast(`Reminder test: session starts in ${leadMinutes} mins`);
          }}
        />

        {/* Workspace Switcher Content */}
        <AnimatePresence mode="wait">
          {activeTab === "calendar" && (
            <motion.div
              key="ws-calendar"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex flex-1 items-stretch overflow-x-hidden"
            >
              <LeftCommandSidebar
                collapsed={sidebarCollapsed}
                onCollapse={() => setSidebarCollapsed(true)}
                language={language}
                chatMessages={chatMessages}
                isThinking={isThinking}
                onSendPrompt={(txt) => handleSendPrompt(txt, null)}
                onClearChat={() => {
                  setCalloutResponse(null);
                  setChatMessages([
                    {
                      id: `CLR_${Date.now()}`,
                      role: "assistant",
                      badge: "READY",
                      tone: "ok",
                      text: "Conversation cleared. Ready for your next task or schedule query.",
                      timestamp: Date.now(),
                    },
                  ]);
                }}
                calloutResponse={calloutResponse}
                onDismissCallout={() => {
                  api.cancelClarification(activeDraftId).catch(() => null);
                  setActiveDraftId(null);
                  setCalloutResponse(null);
                }}
                onReplyClarification={(reply) =>
                  handleSendPrompt(reply, activeDraftId)
                }
                onApproveProposal={async () => {
                  if (!activeProposalId) return;
                  const resp = await api.approveProposal(activeProposalId);
                  await handleOrchestratorResponse(resp);
                }}
                onRejectProposal={async () => {
                  if (activeProposalId) {
                    await api
                      .rejectProposal(activeProposalId)
                      .catch(() => null);
                  }
                  setActiveProposalId(null);
                  setCalloutResponse(null);
                }}
                onResolveOverload={async (action) => {
                  const resp = await api.resolveOverload(
                    action,
                    activeProposalId
                  );
                  await handleOrchestratorResponse(resp);
                }}
                onSubmitManualTask={async (payload) => {
                  const fallbackDl = `${addDaysIso(
                    toLocalDateIso(),
                    1
                  )}T21:00`;
                  const resp = await api.submitManualTask({
                    ...payload,
                    deadline: payload.deadline || fallbackDl,
                  });
                  await handleOrchestratorResponse(resp);
                }}
                taskPool={taskPool}
                onAddPoolTask={(title, minutes) => {
                  pushUndo(`Add '${title}' to Inbox`);
                  setTaskPool((prev) => [
                    {
                      id: `POOL_${Date.now()}`,
                      title,
                      minutes,
                      importance: 3,
                    },
                    ...prev,
                  ]);
                  showToast(`Added '${title}' to Task Pool`);
                }}
                onQuickSchedulePoolTask={async (item) => {
                  pushUndo(`Schedule '${item.title}'`);
                  const resp = await api.createBlock({
                    title: item.title,
                    date: toLocalDateIso(),
                    start_time: "auto",
                    auto_slot: true,
                    duration_minutes: item.minutes,
                    importance: item.importance,
                  });
                  if (resp.status === "OK") {
                    setTaskPool((prev) => prev.filter((p) => p.id !== item.id));
                    await refreshSchedule(weekStart);
                    showToast(`Auto-scheduled '${item.title}'`);
                  }
                }}
                onRemovePoolTask={(id) =>
                  setTaskPool((prev) => prev.filter((p) => p.id !== id))
                }
                feedVisibility={feedVisibility}
                onToggleFeed={(key, checked) =>
                  setFeedVisibility((prev) => ({ ...prev, [key]: checked }))
                }
              />

              <CalendarWorkspace
                language={language}
                weekStart={weekStart}
                monthCursor={monthCursor}
                viewType={viewType}
                onChangeViewType={async (v) => {
                  setViewType(v);
                  if (v === "dayGridMonth") {
                    const m = await api.getMonthSchedule(
                      monthCursor.year,
                      monthCursor.month
                    );
                    setMonthData(m);
                  }
                }}
                onNavigatePeriod={async (dir) => {
                  if (dir === "today") {
                    const today = new Date();
                    const mon = getMondayIso(today);
                    setWeekStart(mon);
                    setMonthCursor({
                      year: today.getFullYear(),
                      month: today.getMonth() + 1,
                    });
                    if (viewType === "dayGridMonth") {
                      const m = await api.getMonthSchedule(
                        today.getFullYear(),
                        today.getMonth() + 1
                      );
                      setMonthData(m);
                    }
                    return;
                  }
                  const step = dir === "next" ? 1 : -1;
                  if (viewType === "dayGridMonth") {
                    let { year, month } = monthCursor;
                    month += step;
                    if (month > 12) {
                      month = 1;
                      year += 1;
                    } else if (month < 1) {
                      month = 12;
                      year -= 1;
                    }
                    setMonthCursor({ year, month });
                    const m = await api.getMonthSchedule(year, month);
                    setMonthData(m);
                  } else {
                    setWeekStart((w) => addDaysIso(w, step * 7));
                  }
                }}
                onJumpToWeekOfDate={(dateIso) => {
                  setWeekStart(getMondayIso(new Date(dateIso + "T00:00:00")));
                  setViewType("timeGridWeek");
                }}
                weekData={weekData}
                monthData={monthData}
                feedVisibility={feedVisibility}
                pinnedIds={pinnedIds}
                completedIds={completedIds}
                hiddenFixedCount={hiddenFixedCount}
                slotZoomPx={slotZoomPx}
                onAdjustZoom={(delta) =>
                  setSlotZoomPx((z) => Math.max(20, Math.min(48, z + delta)))
                }
                onOpenStatsTab={() => setActiveTab("stats")}
                compareGreedyOpen={compareGreedyOpen}
                onToggleCompareGreedy={async () => {
                  const next = !compareGreedyOpen;
                  setCompareGreedyOpen(next);
                  if (next) {
                    setGreedyLoading(true);
                    const g = await api
                      .compareGreedy(weekStart)
                      .catch(() => null);
                    if (g) setGreedyData(g);
                    setGreedyLoading(false);
                  }
                }}
                greedyData={greedyData}
                greedyLoading={greedyLoading}
                onSeedGreedyDemo={handleSeedGreedyDemo}
                seedingDemo={seedingDemo}
                onCreateBlock={async (payload) => {
                  pushUndo(`Create '${payload.title}'`);
                  await api.createBlock({
                    title: payload.title,
                    date: payload.date,
                    start_time: payload.start_time,
                    auto_slot: payload.start_time === "auto",
                    duration_minutes: payload.duration_minutes,
                    importance: payload.importance,
                    recurrence_rule: payload.recurrence_rule,
                    allow_overlap: true,
                  });
                  if (payload.poolIdToRemove) {
                    setTaskPool((prev) =>
                      prev.filter((p) => p.id !== payload.poolIdToRemove)
                    );
                  }
                  await refreshSchedule(weekStart);
                  showToast(`Scheduled '${payload.title}'`);
                }}
                onUpdateBlock={async (payload) => {
                  pushUndo(`Move/Edit '${payload.title}'`);
                  const res = await api.updateBlock({
                    ...payload,
                    ripple_group: true,
                    allow_overlap: false,
                  });
                  await refreshSchedule(weekStart);
                  showToast(res.message || `Updated '${payload.title}'`);
                }}
                onDeleteBlock={async (blk, mode) => {
                  pushUndo(`Delete '${blk.title}'`);
                  await api.deleteBlock({
                    block_id: blk.block_id,
                    task_id: blk.task_id,
                    delete_mode: mode,
                    group_id: blk.group_id,
                    series_id: blk.series_id,
                  });
                  await refreshSchedule(weekStart);
                  showToast(`Deleted '${blk.title}'`, {
                    actionLabel: "Undo",
                    onAction: handleUndo,
                  });
                }}
                onTogglePinBlock={async (blk) => {
                  pushUndo(`Pin '${blk.title}'`);
                  await api.pinBlock({
                    block_id: blk.block_id,
                    task_id: blk.task_id,
                    start_time: blk.start_time,
                    end_time: blk.end_time,
                    title: blk.title,
                  });
                  setPinnedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(blk.block_id)) next.delete(blk.block_id);
                    else next.add(blk.block_id);
                    return next;
                  });
                  await refreshSchedule(weekStart);
                  showToast(`Pinned '${blk.title}'`);
                }}
                onToggleCompleteBlock={async (blk) => {
                  pushUndo(`Complete '${blk.title}'`);
                  await api.completeBlock(blk.block_id, blk.task_id);
                  setCompletedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(blk.block_id)) next.delete(blk.block_id);
                    else next.add(blk.block_id);
                    return next;
                  });
                  await refreshSchedule(weekStart);
                  showToast(`Completed '${blk.title}'`);
                }}
                onClearCompleted={async () => {
                  pushUndo("Clear completed sessions");
                  await api.clearCompleted();
                  setCompletedIds(new Set());
                  await refreshSchedule(weekStart);
                  showToast("Cleared completed sessions");
                }}
                onLinkBlocks={async (firstId, secondId, groupId) => {
                  pushUndo("Link sequential tasks");
                  const res = await api.groupBlocks(
                    "link",
                    [firstId, secondId],
                    groupId
                  );
                  await refreshSchedule(weekStart);
                  showToast(res.message || "Linked tasks into sequence");
                }}
                onUnlinkBlock={async (blockId) => {
                  pushUndo("Unlink task chain");
                  await api.groupBlocks("unlink", [blockId]);
                  await refreshSchedule(weekStart);
                  showToast("Unlinked task from sequential chain");
                }}
                onStartFocusMode={(blk) => {
                  const secs = Math.max(
                    300,
                    Math.min(4 * 3600, (blk.duration_minutes || 25) * 60)
                  );
                  setFocus({
                    active: true,
                    running: true,
                    taskTitle: blk.title,
                    totalSeconds: secs,
                    remainingSeconds: secs,
                  });
                  showToast(`Focus timer started for '${blk.title}'`);
                }}
                onSkipFixedSlot={async (slot: FixedSlotItem) => {
                  pushUndo(`Skip '${slot.title}'`);
                  await api.toggleFixedSlot({
                    event_id: slot.event_id,
                    start_time: slot.start_time,
                    title: slot.title,
                  });
                  setHiddenFixedCount((c) => c + 1);
                  await refreshSchedule(weekStart);
                  showToast(`Skipped '${slot.title}' for this week`);
                }}
                onRestoreFixedSlots={async () => {
                  pushUndo("Restore routine slots");
                  await api.restoreFixedSlots();
                  setHiddenFixedCount(0);
                  await refreshSchedule(weekStart);
                  showToast("Restored hidden fixed slots");
                }}
                sidebarCollapsed={sidebarCollapsed}
              />
            </motion.div>
          )}

          {activeTab === "notes" && (
            <motion.div
              key="ws-notes"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex flex-1"
            >
              <NotesWorkspace
                notes={notes}
                activeNoteId={activeNoteId}
                onSelectNote={setActiveNoteId}
                onUpdateNotes={(nextNotes, label = "Edit note") => {
                  const now = Date.now();
                  if (now - lastNoteSnapRef.current > 1200) {
                    pushUndo(label, "notes");
                    lastNoteSnapRef.current = now;
                  }
                  setNotes(nextNotes);
                  api.saveNotes(nextNotes).catch(() => null);
                }}
              />
            </motion.div>
          )}

          {activeTab === "stats" && (
            <motion.div
              key="ws-stats"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex flex-1"
            >
              <StatsWorkspace
                language={language}
                weekStart={weekStart}
                weekData={weekData}
                completedIds={completedIds}
                taskPoolCount={taskPool.length}
                weeklyGoalHours={weeklyGoalHours}
                onChangeWeeklyGoalHours={(h) => {
                  setWeeklyGoalHours(h);
                  showToast(`Weekly target set to ${h.toFixed(1)}h`);
                }}
                greedyData={greedyData}
                onSeedGreedyDemo={async () => {
                  await handleSeedGreedyDemo();
                  setActiveTab("calendar");
                }}
                onBackToCalendar={() => setActiveTab("calendar")}
              />
            </motion.div>
          )}

          {activeTab === "settings" && (
            <motion.div
              key="ws-settings"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex flex-1"
            >
              <SettingsWorkspace
                language={language}
                onChangeLanguage={(l) => {
                  setLanguage(l);
                  showToast(
                    l === "vi"
                      ? "Đã chuyển sang Tiếng Việt"
                      : "Language set to English",
                    { log: false }
                  );
                }}
                theme={theme}
                onChangeTheme={setTheme}
                fontScale={fontScale}
                onChangeFontScale={setFontScale}
                slotZoomPx={slotZoomPx}
                onChangeSlotZoomPx={setSlotZoomPx}
                leadMinutes={leadMinutes}
                onChangeLeadMinutes={setLeadMinutes}
                onBackToCalendar={() => setActiveTab("calendar")}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Block Busy Time Modal */}
        <Dialog open={busyModalOpen} onOpenChange={setBusyModalOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Block Busy Time</DialogTitle>
              <DialogDescription>
                Add an appointment or sudden commitment. Overlapping unpinned
                study sessions automatically re-optimize around it.
              </DialogDescription>
            </DialogHeader>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                pushUndo(`Block '${busyTitle}'`);
                setBusyModalOpen(false);
                await api.blockBusyTime({
                  title: busyTitle.trim() || "Busy Time",
                  date: busyDate,
                  start_time: busyStart,
                  end_time: busyEnd,
                });
                await refreshSchedule(weekStart);
                showToast(
                  `Blocked '${busyTitle}' (${busyStart}–${busyEnd}) & re-optimized schedule`
                );
              }}
              className="space-y-3 pt-1 text-xs"
            >
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">
                  Commitment Title
                </label>
                <input
                  type="text"
                  required
                  value={busyTitle}
                  onChange={(e) => setBusyTitle(e.target.value)}
                  className="w-full rounded-md border bg-background px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Day</label>
                <input
                  type="date"
                  required
                  value={busyDate}
                  onChange={(e) => setBusyDate(e.target.value)}
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Start Time
                  </label>
                  <input
                    type="time"
                    required
                    value={busyStart}
                    onChange={(e) => setBusyStart(e.target.value)}
                    className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    End Time
                  </label>
                  <input
                    type="time"
                    required
                    value={busyEnd}
                    onChange={(e) => setBusyEnd(e.target.value)}
                    className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setBusyModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit">Block Time & Re-optimize</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* Persistent Picture-in-Picture Focus Mode HUD */}
        <PipFocusHud
          focus={focus}
          onTogglePause={() =>
            setFocus((prev) => ({ ...prev, running: !prev.running }))
          }
          onClose={() =>
            setFocus((prev) => ({ ...prev, active: false, running: false }))
          }
        />

        {/* Floating Spring Toast Notifications */}
        <div
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2"
        >
          <AnimatePresence>
            {toasts.map((t) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.96 }}
                className="flex items-center gap-2.5 rounded-lg border bg-popover px-3.5 py-2 text-xs font-medium text-popover-foreground shadow-lg"
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>{t.message}</span>
                {t.actionLabel && t.onAction && (
                  <button
                    type="button"
                    onClick={t.onAction}
                    className="ml-1 font-semibold text-primary underline hover:opacity-85"
                  >
                    {t.actionLabel}
                  </button>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>
    </TooltipProvider>
  );
}
export default App;
