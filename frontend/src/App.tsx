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
import {
  TopHeaderBar,
  type FocusTimerState,
  type WorkspaceMode,
} from "@/components/TopHeaderBar";
import {
  LeftNavigatorRail,
  type FeedVisibility,
} from "@/components/LeftNavigatorRail";
import {
  CalendarStage,
  type CalendarViewType,
} from "@/components/CalendarStage";
import { RightCopilotDrawer } from "@/components/RightCopilotDrawer";
import { AlgorithmLabStudio } from "@/components/AlgorithmLabStudio";
import { api } from "@/lib/api";
import {
  addDaysIso,
  formatTimeRange,
  getMondayIso,
  pad2,
  toLocalDateIso,
} from "@/lib/utils";
import type {
  ChatMessage,
  FixedSlotItem,
  GreedyComparisonResponse,
  PipelineStepInfo,
  ScheduledBlockItem,
  TaskPoolItem,
  WeekScheduleData,
} from "@/types";

const DEFAULT_BACKLOG: TaskPoolItem[] = [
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
    title: "Prepare Group Project Outline",
    minutes: 90,
    importance: 4,
  },
];

interface HistorySnapshot {
  label: string;
  blocks: any[];
  busy_slots: any[];
  pinned_ids: string[];
  completed_ids: string[];
  task_pool: TaskPoolItem[];
}

interface ToastItem {
  id: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

function parseIcsEvents(icsText: string): {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
}[] {
  const results: {
    title: string;
    date: string;
    startTime: string;
    endTime: string;
  }[] = [];
  const blocks = icsText.split("BEGIN:VEVENT").slice(1);
  for (const raw of blocks) {
    const endIdx = raw.indexOf("END:VEVENT");
    const body = endIdx >= 0 ? raw.slice(0, endIdx) : raw;
    const sumMatch = body.match(/^SUMMARY[^:]*:(.*)$/m);
    const dtStartMatch = body.match(/^DTSTART[^:]*:(\d{8}T\d{4,6})/m);
    const dtEndMatch = body.match(/^DTEND[^:]*:(\d{8}T\d{4,6})/m);
    if (!dtStartMatch) continue;
    const s = dtStartMatch[1];
    const e = dtEndMatch ? dtEndMatch[1] : s;
    const date = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    const startTime = `${s.slice(9, 11)}:${s.slice(11, 13)}`;
    const endTime =
      e !== s
        ? `${e.slice(9, 11)}:${e.slice(11, 13)}`
        : `${pad2(Math.min(23, Number(s.slice(9, 11)) + 1))}:${s.slice(11, 13)}`;
    results.push({
      title: (sumMatch?.[1] || "Imported Event").trim(),
      date,
      startTime,
      endTime,
    });
  }
  return results;
}

export function App() {
  const nowInit = new Date();

  // Core Workspace Layout State (3-pane Notion Calendar + Right AI Copilot + Dedicated Algorithm Lab)
  const [mode, setMode] = useState<WorkspaceMode>("schedule");
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sidebarCollapsed") === "true";
    } catch {
      return false;
    }
  });
  const [rightOpen, setRightOpen] = useState<boolean>(true);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("appa_theme_v13") === "light"
        ? "light"
        : "dark";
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

  // Calendar State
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
  const [slotZoomPx, setSlotZoomPx] = useState<number>(26);
  const [weekData, setWeekData] = useState<WeekScheduleData | null>(null);
  const [monthData, setMonthData] = useState<any | null>(null);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set());
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [hiddenFixedCount, setHiddenFixedCount] = useState<number>(0);

  // Greedy vs Anti-Greedy Comparison State
  const [showGreedyGhost, setShowGreedyGhost] = useState<boolean>(false);
  const [greedyData, setGreedyData] =
    useState<GreedyComparisonResponse | null>(null);
  const [greedyLoading, setGreedyLoading] = useState<boolean>(false);
  const [seedingDemo, setSeedingDemo] = useState<boolean>(false);

  // Copilot Chat State
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "WELCOME",
      role: "assistant",
      badge: "COPILOT",
      tone: "ok",
      text: "Describe your study tasks or personal habits in English or Vietnamese—or click 'Seed 4-Course Demo' below to watch the Anti-Greedy + DAG solver space a 14-hour exam week.",
      timestamp: Date.now(),
    },
  ]);
  const [isThinking, setIsThinking] = useState<boolean>(false);
  const [calloutResponse, setCalloutResponse] = useState<any | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null);

  // Backlog & Visibility Layers
  const [taskPool, setTaskPool] = useState<TaskPoolItem[]>(DEFAULT_BACKLOG);
  const [feedVisibility, setFeedVisibility] = useState<FeedVisibility>({
    fixed: true,
    study: true,
    coding: true,
    personal: true,
  });

  // Block Busy Time Modal
  const [busyModalOpen, setBusyModalOpen] = useState<boolean>(false);
  const [busyTitle, setBusyTitle] = useState("Personal Appointment");
  const [busyDate, setBusyDate] = useState(toLocalDateIso());
  const [busyStart, setBusyStart] = useState("14:00");
  const [busyEnd, setBusyEnd] = useState("16:00");

  // Dynamic Island Focus Timer
  const [focus, setFocus] = useState<FocusTimerState>({
    active: false,
    running: false,
    taskTitle: "Study Session",
    totalSeconds: 1500,
    remainingSeconds: 1500,
  });

  // Undo / Redo, Per-Task Luminance & Toasts
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [highlightedBlockIds, setHighlightedBlockIds] = useState<Set<string>>(
    new Set()
  );
  const highlightTimerRef = useRef<number | null>(null);
  const prevWeekRef = useRef<string | null>(null);
  const prevBlockFingerprintsRef = useRef<Map<string, string>>(new Map());

  const flashTaskBlocks = useCallback((ids: string[]) => {
    const cleanIds = Array.from(new Set(ids.filter(Boolean)));
    if (cleanIds.length === 0) return;
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    // Reset then apply on next animation frame so repeat edits to the same block replay the glow
    setHighlightedBlockIds(new Set());
    window.requestAnimationFrame(() => {
      setHighlightedBlockIds(new Set(cleanIds));
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedBlockIds(new Set());
        highlightTimerRef.current = null;
      }, 2650);
    });
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("appa_theme_v13", theme);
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
    try {
      localStorage.setItem(
        "sidebarCollapsed",
        leftCollapsed ? "true" : "false"
      );
    } catch {
      // ignore
    }
  }, [leftCollapsed]);

  const showToast = useCallback(
    (
      message: string,
      opts?: { actionLabel?: string; onAction?: () => void }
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
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const refreshSchedule = useCallback(
    async (
      targetWeek = weekStart,
      opts?: { highlightChanges?: boolean; explicitBlockIds?: string[] }
    ) => {
      try {
        const wData = await api.getWeekSchedule(targetWeek);
        const nextBlocks: ScheduledBlockItem[] = wData.blocks || [];
        const nextFingerprints = new Map<string, string>();
        for (const b of nextBlocks) {
          nextFingerprints.set(
            b.block_id,
            `${b.start_time}|${b.end_time}|${b.title}`
          );
        }

        if (opts?.highlightChanges) {
          const toFlash: string[] = [...(opts.explicitBlockIds || [])];
          if (prevWeekRef.current === targetWeek) {
            for (const b of nextBlocks) {
              const prevFp = prevBlockFingerprintsRef.current.get(b.block_id);
              const currFp = nextFingerprints.get(b.block_id);
              if (!prevFp || prevFp !== currFp) {
                toFlash.push(b.block_id);
              }
            }
          }
          flashTaskBlocks(toFlash);
        }

        prevWeekRef.current = targetWeek;
        prevBlockFingerprintsRef.current = nextFingerprints;

        setWeekData(wData);
        if (viewType === "dayGridMonth") {
          const mData = await api.getMonthSchedule(
            monthCursor.year,
            monthCursor.month
          );
          setMonthData(mData);
        }
        setGreedyLoading(true);
        const gData = await api.compareGreedy(targetWeek);
        setGreedyData(gData);
        setGreedyLoading(false);
      } catch (err: any) {
        setGreedyLoading(false);
        showToast(err.message || "Could not load schedule");
      }
    },
    [weekStart, viewType, monthCursor, showToast, flashTaskBlocks]
  );

  useEffect(() => {
    refreshSchedule(weekStart);
  }, [refreshSchedule, weekStart]);

  // Focus timer countdown
  useEffect(() => {
    if (!focus.active || !focus.running) return;
    const id = setInterval(() => {
      setFocus((prev) => {
        if (prev.remainingSeconds <= 1) {
          showToast(`Focus completed: ${prev.taskTitle}`);
          return { ...prev, running: false, remainingSeconds: 0 };
        }
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [focus.active, focus.running, showToast]);

  // Undo / Redo Snapshot Management
  const captureSnapshot = useCallback(
    (label: string): HistorySnapshot => ({
      label,
      blocks: (weekData?.blocks || []).map((b) => ({ ...b })),
      busy_slots: (weekData?.busy_slots || []).map((s) => ({ ...s })),
      pinned_ids: Array.from(pinnedIds),
      completed_ids: Array.from(completedIds),
      task_pool: taskPool.map((t) => ({ ...t })),
    }),
    [weekData, pinnedIds, completedIds, taskPool]
  );

  const pushUndo = useCallback(
    (label: string) => {
      setUndoStack((prev) => [...prev.slice(-29), captureSnapshot(label)]);
      setRedoStack([]);
    },
    [captureSnapshot]
  );

  const applySnapshot = useCallback(
    async (snap: HistorySnapshot) => {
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
    },
    [refreshSchedule, weekStart]
  );

  const handleUndo = useCallback(async () => {
    if (undoStack.length === 0) return;
    const target = undoStack[undoStack.length - 1];
    const current = captureSnapshot(target.label);
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-29), current]);
    await applySnapshot(target);
    showToast(`Undid: ${target.label}`);
  }, [undoStack, captureSnapshot, applySnapshot, showToast]);

  const handleRedo = useCallback(async () => {
    if (redoStack.length === 0) return;
    const target = redoStack[redoStack.length - 1];
    const current = captureSnapshot(target.label);
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-29), current]);
    await applySnapshot(target);
    showToast(`Redid: ${target.label}`);
  }, [redoStack, captureSnapshot, applySnapshot, showToast]);

  // Global Shortcuts: Ctrl+\ Left Navigator, Ctrl+J Right Copilot, Ctrl+Z Undo, Ctrl+Y Redo, W/M/A Views
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      const inInput =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "\\") {
        e.preventDefault();
        setMode("schedule");
        setLeftCollapsed((v) => !v);
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        (e.key === "j" || e.key === "J")
      ) {
        e.preventDefault();
        setMode("schedule");
        setRightOpen((v) => !v);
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
        mode === "schedule"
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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, handleUndo, handleRedo]);

  // Build Visible 4-Stage Pipeline Trace from OrchestratorResponse
  const buildPipelineTrace = (resp: any): PipelineStepInfo[] => {
    const steps: PipelineStepInfo[] = [
      {
        stage: "Guardrail",
        detail: "Safety & prompt-injection check passed",
        status: "done",
      },
    ];
    if (resp.parser_used && resp.parser_used !== "none") {
      steps.push({
        stage: resp.parser_used === "llm" ? "Gemini NLU" : "Hybrid NLU",
        detail: `Parser: ${resp.parser_used}`,
        status: "done",
      });
    }
    if (resp.route === "RETRIEVE_TEMPLATE_AND_SCHEDULE") {
      steps.push({
        stage: "Template Match",
        detail: "Historical duration matched",
        status: "done",
      });
    }
    if (resp.status === "OK") {
      steps.push(
        {
          stage: "Kahn's DAG",
          detail: "Topological order & cycle check",
          status: "done",
        },
        {
          stage: "Anti-Greedy",
          detail: "Multi-day pacing + 15m recovery buffer",
          status: "done",
        }
      );
    }
    return steps;
  };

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
          const firstIso = [...blocks].map((b) => b.start_time).sort()[0];
          const mon = getMondayIso(new Date(firstIso));
          if (mon !== weekStart) {
            nextWeek = mon;
            setWeekStart(mon);
          }
        }
        const isCommitment =
          blocks.length > 0 &&
          blocks.every((b) => b.entry_type === "personal_commitment");
        const slotList =
          blocks.length > 0
            ? ` → ${blocks
                .slice(0, 3)
                .map(
                  (b) =>
                    `${b.start_time.slice(5, 10)} ${formatTimeRange(
                      b.start_time,
                      b.end_time
                    )}`
                )
                .join(", ")}${
                blocks.length > 3 ? ` (+${blocks.length - 3} more)` : ""
              }`
            : "";

        setMessages((prev) => [
          ...prev,
          {
            id: `A_${Date.now()}`,
            role: "assistant",
            tone: isCommitment ? "commitment" : "ok",
            badge: isCommitment ? "COMMITMENT" : "SCHEDULED",
            text: `${resp.message || "Schedule updated."}${slotList}`,
            blocksCreated: blocks.length,
            pipeline: buildPipelineTrace(resp),
            timestamp: Date.now(),
          },
        ]);
        showToast(resp.message || "Schedule updated");
        await refreshSchedule(nextWeek, {
          highlightChanges: true,
          explicitBlockIds: blocks.map((b) => b.block_id),
        });
        return;
      }

      if (resp.status === "QUERY_RESULT") {
        setCalloutResponse(null);
        setMessages((prev) => [
          ...prev,
          {
            id: `A_${Date.now()}`,
            role: "assistant",
            tone: "ok",
            badge: "SCHEDULE QUERY",
            text: resp.message || "Here is your schedule overview.",
            pipeline: [
              { stage: "Guardrail", detail: "Passed", status: "done" },
              {
                stage: "SQLite Query",
                detail: "Direct database read (0 LLM latency)",
                status: "done",
              },
            ],
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      setCalloutResponse(resp);
      setMessages((prev) => [
        ...prev,
        {
          id: `A_${Date.now()}`,
          role: "assistant",
          tone: resp.status === "REJECTED" ? "error" : "warn",
          badge: resp.status,
          text: resp.message || "Action needed below.",
          timestamp: Date.now(),
        },
      ]);
    },
    [weekStart, refreshSchedule, showToast]
  );

  const handleSendPrompt = async (text: string, draftId?: string | null) => {
    pushUndo(`AI Schedule '${text.slice(0, 18)}'`);
    setMessages((prev) => [
      ...prev,
      { id: `U_${Date.now()}`, role: "user", text, timestamp: Date.now() },
    ]);
    setIsThinking(true);
    try {
      const resp = await api.submitPrompt(text, language, draftId);
      await handleOrchestratorResponse(resp);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `ERR_${Date.now()}`,
          role: "assistant",
          tone: "error",
          badge: "ERROR",
          text: err.message || "Request failed.",
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsThinking(false);
    }
  };

  const handleSeedDemoWeek = async () => {
    pushUndo("Seed 4-Course Exam Week");
    setSeedingDemo(true);
    try {
      const res = await api.seedAntiGreedyDemo(weekStart);
      setShowGreedyGhost(true);
      await refreshSchedule(weekStart, { highlightChanges: true });
      setMessages((prev) => [
        ...prev,
        {
          id: `SEED_${Date.now()}`,
          role: "assistant",
          tone: "ok",
          badge: "ANTI-GREEDY DEMO",
          text: `${res.message}. Dashed orange [GREEDY] ghost blocks are now overlaid on your timetable so you can compare Naive cramming vs. Anti-Greedy spacing.`,
          blocksCreated: res.blocks_count,
          pipeline: [
            { stage: "4 Courses (14h)", detail: "Demo workload", status: "done" },
            { stage: "Kahn's DAG", detail: "DSA -> Networks Lab", status: "done" },
            { stage: "Max-Heap P(t)", detail: "ADR-003 formula", status: "done" },
            { stage: "Anti-Greedy", detail: "-50% daily variance", status: "done" },
          ],
          timestamp: Date.now(),
        },
      ]);
      showToast("Seeded 4-course exam week & activated Greedy Ghost diff");
    } catch (err: any) {
      showToast(err.message || "Could not seed demo week");
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleExportIcs = () => {
    const blocks = weekData?.blocks || [];
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Academic Personal Productivity Assistant//EN",
    ];
    for (const b of blocks) {
      lines.push(
        "BEGIN:VEVENT",
        `UID:${b.block_id}@academic-productivity-assistant.local`,
        `DTSTART:${b.start_time.replace(/[-:]/g, "").slice(0, 15)}`,
        `DTEND:${b.end_time.replace(/[-:]/g, "").slice(0, 15)}`,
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
    showToast(`Exported ${blocks.length} session(s) to academic_schedule.ics`);
  };

  const handleImportIcs = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseIcsEvents(text).slice(0, 25);
      if (parsed.length === 0) {
        showToast("No VEVENT entries found in .ics file");
        return;
      }
      pushUndo(`Import ${file.name}`);
      for (const ev of parsed) {
        await api.blockBusyTime({
          title: ev.title,
          date: ev.date,
          start_time: ev.startTime,
          end_time: ev.endTime,
        });
      }
      const firstMon = getMondayIso(new Date(parsed[0].date + "T00:00:00"));
      setWeekStart(firstMon);
      await refreshSchedule(firstMon, { highlightChanges: true });
      showToast(`Imported ${parsed.length} event(s) from ${file.name}`);
    } catch (err: any) {
      showToast(err.message || "Failed to import .ics file");
    }
  };

  return (
    <TooltipProvider delayDuration={160}>
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        {/* Slim 48px Global Top Bar */}
        <TopHeaderBar
          mode={mode}
          onSelectMode={setMode}
          leftCollapsed={leftCollapsed}
          onToggleLeft={() => setLeftCollapsed((v) => !v)}
          rightOpen={rightOpen}
          onToggleRight={() => {
            if (mode !== "schedule") setMode("schedule");
            setRightOpen((v) => !v);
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
          onToggleLanguage={() =>
            setLanguage((l) => (l === "en" ? "vi" : "en"))
          }
          onOpenBusyModal={() => setBusyModalOpen(true)}
          onExportIcs={handleExportIcs}
          onImportIcsFile={handleImportIcs}
          focus={focus}
          onTogglePauseFocus={() =>
            setFocus((f) => ({ ...f, running: !f.running }))
          }
          onStopFocus={() =>
            setFocus((f) => ({ ...f, active: false, running: false }))
          }
        />

        {/* Main Workspace Body */}
        {mode === "schedule" ? (
          <div className="flex flex-1 items-stretch overflow-hidden">
            {/* Pane 1: Calm Notion-Calendar Mini Month + Backlog + Layers */}
            <LeftNavigatorRail
              collapsed={leftCollapsed}
              language={language}
              weekStart={weekStart}
              onSelectDate={(dateIso) => {
                const dt = new Date(dateIso + "T00:00:00");
                setWeekStart(getMondayIso(dt));
                setMonthCursor({
                  year: dt.getFullYear(),
                  month: dt.getMonth() + 1,
                });
                if (viewType === "dayGridMonth") {
                  setViewType("timeGridWeek");
                }
              }}
              scheduledBlocks={weekData?.blocks || []}
              taskPool={taskPool}
              onAddPoolTask={(title, minutes) => {
                pushUndo(`Add '${title}' to Backlog`);
                setTaskPool((prev) => [
                  { id: `POOL_${Date.now()}`, title, minutes, importance: 3 },
                  ...prev,
                ]);
                showToast(`Added '${title}' to Backlog`);
              }}
              onQuickSchedulePoolTask={async (item) => {
                pushUndo(`Auto-fit '${item.title}'`);
                const resp = await api.createBlock({
                  title: item.title,
                  date: toLocalDateIso(),
                  start_time: "auto",
                  auto_slot: true,
                  duration_minutes: item.minutes,
                  importance: item.importance,
                });
                if (resp.status === "OK") {
                  const createdIds = [
                    resp.block?.block_id,
                    ...((resp.blocks || []).map((b: any) => b.block_id)),
                  ].filter(Boolean);
                  setTaskPool((prev) => prev.filter((p) => p.id !== item.id));
                  await refreshSchedule(weekStart, {
                    highlightChanges: true,
                    explicitBlockIds: createdIds,
                  });
                  showToast(`Scheduled '${item.title}'`);
                }
              }}
              onRemovePoolTask={(id) =>
                setTaskPool((prev) => prev.filter((p) => p.id !== id))
              }
              feedVisibility={feedVisibility}
              onToggleFeed={(k, v) =>
                setFeedVisibility((prev) => ({ ...prev, [k]: v }))
              }
              showGreedyGhost={showGreedyGhost}
              onToggleGreedyGhost={setShowGreedyGhost}
            />

            {/* Pane 2: Full-Height Flush FullCalendar Center Stage */}
            <CalendarStage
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
                  setWeekStart(getMondayIso(today));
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
              weekData={weekData}
              monthData={monthData}
              feedVisibility={feedVisibility}
              pinnedIds={pinnedIds}
              completedIds={completedIds}
              hiddenFixedCount={hiddenFixedCount}
              slotZoomPx={slotZoomPx}
              onAdjustZoom={(d) =>
                setSlotZoomPx((z) => Math.max(20, Math.min(46, z + d)))
              }
              showGreedyGhost={showGreedyGhost}
              onToggleGreedyGhost={() => setShowGreedyGhost((v) => !v)}
              greedyData={greedyData}
              onSeedGreedyDemo={handleSeedDemoWeek}
              seedingDemo={seedingDemo}
              onOpenLab={() => setMode("lab")}
              leftCollapsed={leftCollapsed}
              rightOpen={rightOpen}
              highlightedBlockIds={highlightedBlockIds}
              onCreateBlock={async (payload) => {
                pushUndo(`Create '${payload.title}'`);
                const resp = await api.createBlock({
                  title: payload.title,
                  date: payload.date,
                  start_time: payload.start_time,
                  auto_slot: payload.start_time === "auto",
                  duration_minutes: payload.duration_minutes,
                  importance: payload.importance,
                  recurrence_rule: payload.recurrence_rule,
                  allow_overlap: true,
                });
                const createdIds = [
                  resp?.block?.block_id,
                  ...((resp?.blocks || []).map((b: any) => b.block_id)),
                ].filter(Boolean);
                if (payload.poolIdToRemove) {
                  setTaskPool((prev) =>
                    prev.filter((p) => p.id !== payload.poolIdToRemove)
                  );
                }
                await refreshSchedule(weekStart, {
                  highlightChanges: true,
                  explicitBlockIds: createdIds,
                });
                showToast(`Created '${payload.title}'`);
              }}
              onUpdateBlock={async (payload) => {
                pushUndo(`Update '${payload.title}'`);
                const res = await api.updateBlock({
                  ...payload,
                  ripple_group: true,
                  allow_overlap: false,
                });
                const updatedIds = [
                  payload.block_id,
                  res?.block?.block_id,
                  ...(res?.rippled_block_ids || []),
                ].filter(Boolean);
                await refreshSchedule(weekStart, {
                  highlightChanges: true,
                  explicitBlockIds: updatedIds,
                });
                showToast(res.message || `Updated '${payload.title}'`);
              }}
              onDeleteBlock={async (blk, delMode) => {
                pushUndo(`Delete '${blk.title}'`);
                await api.deleteBlock({
                  block_id: blk.block_id,
                  task_id: blk.task_id,
                  delete_mode: delMode,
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
                pushUndo("Clear completed");
                await api.clearCompleted();
                setCompletedIds(new Set());
                await refreshSchedule(weekStart);
                showToast("Cleared completed sessions");
              }}
              onLinkBlocks={async (a, b, gid) => {
                pushUndo("Link sequential chain");
                await api.groupBlocks("link", [a, b], gid);
                await refreshSchedule(weekStart);
                showToast("Linked tasks into sequential chain");
              }}
              onUnlinkBlock={async (bid) => {
                pushUndo("Unlink chain");
                await api.groupBlocks("unlink", [bid]);
                await refreshSchedule(weekStart);
                showToast("Unlinked task from chain");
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
                showToast(`Focus timer started: ${blk.title}`);
              }}
              onSkipFixedSlot={async (slot: FixedSlotItem) => {
                pushUndo(`Hide '${slot.title}'`);
                await api.toggleFixedSlot({
                  event_id: slot.event_id,
                  start_time: slot.start_time,
                  title: slot.title,
                });
                setHiddenFixedCount((c) => c + 1);
                await refreshSchedule(weekStart);
                showToast(`Hidden '${slot.title}' for this week`);
              }}
              onRestoreFixedSlots={async () => {
                pushUndo("Restore hidden slots");
                await api.restoreFixedSlots();
                setHiddenFixedCount(0);
                await refreshSchedule(weekStart);
                showToast("Restored hidden fixed slots");
              }}
            />

            {/* Pane 3: Spacious Full-Height Right AI Copilot Drawer */}
            <RightCopilotDrawer
              open={rightOpen}
              onClose={() => setRightOpen(false)}
              language={language}
              messages={messages}
              isThinking={isThinking}
              onSendPrompt={(txt) => handleSendPrompt(txt, null)}
              onClearChat={() => {
                setCalloutResponse(null);
                setMessages([
                  {
                    id: `CLR_${Date.now()}`,
                    role: "assistant",
                    badge: "COPILOT",
                    tone: "ok",
                    text: "Chat history cleared. Ready for your next schedule request.",
                    timestamp: Date.now(),
                  },
                ]);
              }}
              onSeedDemoWeek={handleSeedDemoWeek}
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
                  await api.rejectProposal(activeProposalId).catch(() => null);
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
                const fallbackDl = `${addDaysIso(toLocalDateIso(), 1)}T21:00`;
                const resp = await api.submitManualTask({
                  ...payload,
                  deadline: payload.deadline || fallbackDl,
                });
                await handleOrchestratorResponse(resp);
              }}
            />
          </div>
        ) : (
          <AlgorithmLabStudio
            language={language}
            weekStart={weekStart}
            weekData={weekData}
            completedIds={completedIds}
            greedyData={greedyData}
            loading={greedyLoading}
            seeding={seedingDemo}
            onSeedDemoWeek={handleSeedDemoWeek}
            onViewOverlayOnCalendar={() => {
              setShowGreedyGhost(true);
              setMode("schedule");
            }}
            onBackToSchedule={() => setMode("schedule")}
          />
        )}

        {/* Block Busy Time Modal */}
        <Dialog open={busyModalOpen} onOpenChange={setBusyModalOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Block Busy Time</DialogTitle>
              <DialogDescription>
                Add an appointment or sudden commitment. Overlapping unpinned
                study sessions automatically shift to open slots.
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
                await refreshSchedule(weekStart, { highlightChanges: true });
                showToast(`Blocked '${busyTitle}' & re-optimized schedule`);
              }}
              className="space-y-3 pt-1 text-xs"
            >
              <input
                type="text"
                required
                value={busyTitle}
                onChange={(e) => setBusyTitle(e.target.value)}
                placeholder="Commitment title"
                className="w-full rounded-md border bg-background px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="date"
                  required
                  value={busyDate}
                  onChange={(e) => setBusyDate(e.target.value)}
                  className="rounded-md border bg-background px-2 py-1.5 text-xs"
                />
                <input
                  type="time"
                  required
                  value={busyStart}
                  onChange={(e) => setBusyStart(e.target.value)}
                  className="rounded-md border bg-background px-2 py-1.5 text-xs"
                />
                <input
                  type="time"
                  required
                  value={busyEnd}
                  onChange={(e) => setBusyEnd(e.target.value)}
                  className="rounded-md border bg-background px-2 py-1.5 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setBusyModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit">Block & Re-optimize</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* Minimal Bottom Toast Stack */}
        <div
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-1.5"
        >
          <AnimatePresence>
            {toasts.map((t) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.96 }}
                className="flex items-center gap-2 rounded-full border bg-popover px-3.5 py-1.5 text-xs font-medium text-popover-foreground shadow-lg"
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>{t.message}</span>
                {t.actionLabel && t.onAction && (
                  <button
                    type="button"
                    onClick={t.onAction}
                    className="ml-1 font-semibold text-primary underline"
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
