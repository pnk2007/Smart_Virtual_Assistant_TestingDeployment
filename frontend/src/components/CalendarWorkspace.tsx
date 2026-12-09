import React, { useEffect, useMemo, useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import listPlugin from "@fullcalendar/list";
import interactionPlugin from "@fullcalendar/interaction";
import type {
  DateSelectArg,
  EventClickArg,
  EventContentArg,
  EventDropArg,
} from "@fullcalendar/core";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  GitBranch,
  Link2,
  Lock,
  Pin,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
  Unlink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { GreedyComparisonPanel } from "@/components/GreedyComparisonPanel";
import type { FeedVisibility } from "@/components/LeftCommandSidebar";
import {
  addDaysIso,
  classifyBlockCategory,
  cn,
  formatTimeRange,
  getMondayIso,
  pad2,
  toLocalDateIso,
} from "@/lib/utils";
import type {
  FixedSlotItem,
  GreedyComparisonResponse,
  ScheduledBlockItem,
  WeekScheduleData,
} from "@/types";

export type CalendarViewType = "timeGridWeek" | "dayGridMonth" | "listWeek";

interface CalendarWorkspaceProps {
  language: "en" | "vi";
  weekStart: string;
  monthCursor: { year: number; month: number };
  viewType: CalendarViewType;
  onChangeViewType: (v: CalendarViewType) => void;
  onNavigatePeriod: (dir: "prev" | "today" | "next") => void;
  onJumpToWeekOfDate: (dateIso: string) => void;
  weekData: WeekScheduleData | null;
  monthData: any | null;
  feedVisibility: FeedVisibility;
  pinnedIds: Set<string>;
  completedIds: Set<string>;
  hiddenFixedCount: number;
  slotZoomPx: number;
  onAdjustZoom: (delta: number) => void;
  onOpenStatsTab: () => void;
  // Greedy comparison props
  compareGreedyOpen: boolean;
  onToggleCompareGreedy: () => void;
  greedyData: GreedyComparisonResponse | null;
  greedyLoading: boolean;
  onSeedGreedyDemo: () => void;
  seedingDemo: boolean;
  // CRUD callbacks
  onCreateBlock: (payload: {
    title: string;
    date: string;
    start_time: string;
    duration_minutes: number;
    importance: number;
    recurrence_rule: string;
    poolIdToRemove?: string;
  }) => Promise<void>;
  onUpdateBlock: (payload: {
    block_id: string;
    task_id?: string;
    title: string;
    date: string;
    start_time: string;
    duration_minutes: number;
    recurrence_rule?: string;
    scope?: string;
  }) => Promise<void>;
  onDeleteBlock: (
    blk: ScheduledBlockItem,
    mode: "single" | "sequence" | "series_all"
  ) => Promise<void>;
  onTogglePinBlock: (blk: ScheduledBlockItem) => Promise<void>;
  onToggleCompleteBlock: (blk: ScheduledBlockItem) => Promise<void>;
  onClearCompleted: () => Promise<void>;
  onLinkBlocks: (firstId: string, secondId: string, groupId?: string | null) => Promise<void>;
  onUnlinkBlock: (blockId: string) => Promise<void>;
  onStartFocusMode: (blk: ScheduledBlockItem) => void;
  onSkipFixedSlot: (slot: FixedSlotItem) => Promise<void>;
  onRestoreFixedSlots: () => Promise<void>;
  sidebarCollapsed: boolean;
}

const FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const CalendarWorkspace: React.FC<CalendarWorkspaceProps> = ({
  language,
  weekStart,
  monthCursor,
  viewType,
  onChangeViewType,
  onNavigatePeriod,
  weekData,
  monthData,
  feedVisibility,
  pinnedIds,
  completedIds,
  hiddenFixedCount,
  slotZoomPx,
  onAdjustZoom,
  onOpenStatsTab,
  compareGreedyOpen,
  onToggleCompareGreedy,
  greedyData,
  greedyLoading,
  onSeedGreedyDemo,
  seedingDemo,
  onCreateBlock,
  onUpdateBlock,
  onDeleteBlock,
  onTogglePinBlock,
  onToggleCompleteBlock,
  onClearCompleted,
  onLinkBlocks,
  onUnlinkBlock,
  onStartFocusMode,
  onSkipFixedSlot,
  onRestoreFixedSlots,
  sidebarCollapsed,
}) => {
  const calendarRef = useRef<FullCalendar | null>(null);

  // Quick-Create Dialog state (triggered by click-and-drag on empty grid or right-click)
  const [createModal, setCreateModal] = useState<{
    open: boolean;
    date: string;
    startTime: string;
    duration: number;
  }>({
    open: false,
    date: toLocalDateIso(),
    startTime: "09:00",
    duration: 60,
  });
  const [newTitle, setNewTitle] = useState("");
  const [newImportance, setNewImportance] = useState(3);
  const [newRecurrence, setNewRecurrence] = useState("NONE");

  // Event Inspector / Edit Dialog state
  const [selectedScheduled, setSelectedScheduled] =
    useState<ScheduledBlockItem | null>(null);
  const [selectedFixed, setSelectedFixed] = useState<FixedSlotItem | null>(
    null
  );
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editDuration, setEditDuration] = useState(60);
  const [editRecurrence, setEditRecurrence] = useState("NONE");
  const [linkTargetId, setLinkTargetId] = useState("");

  // Sync FullCalendar view & date whenever state changes
  useEffect(() => {
    const api = calendarRef.current?.getApi();
    if (!api) return;
    if (api.view.type !== viewType) {
      api.changeView(viewType);
    }
    if (viewType === "dayGridMonth") {
      const targetDate = `${monthCursor.year}-${pad2(monthCursor.month)}-01`;
      api.gotoDate(targetDate);
    } else {
      api.gotoDate(weekStart);
    }
  }, [viewType, weekStart, monthCursor]);

  // Recalculate FullCalendar size smoothly when collapsible sidebar animates
  useEffect(() => {
    const id = setTimeout(() => {
      calendarRef.current?.getApi().updateSize();
    }, 280);
    return () => clearTimeout(id);
  }, [sidebarCollapsed, compareGreedyOpen]);

  // Active data source based on view
  const activeSource = viewType === "dayGridMonth" && monthData ? monthData : weekData;

  // Compute daily scheduled hours for header capacity meters & summary pills
  const { dailyStudyHoursMap, totalStudyHours, freeHours, busiestLabel } =
    useMemo(() => {
      const map: Record<string, number> = {};
      const dayTotalMap: Record<string, number> = {};
      const blocks: ScheduledBlockItem[] = activeSource?.blocks || [];
      const fixed: FixedSlotItem[] = [
        ...(activeSource?.fixed_slots || []),
        ...(activeSource?.busy_slots || []),
      ];

      let studyMins = 0;
      for (const b of blocks) {
        if (completedIds.has(b.block_id)) continue;
        const dKey = b.start_time.slice(0, 10);
        map[dKey] = (map[dKey] || 0) + b.duration_minutes / 60;
        dayTotalMap[dKey] = (dayTotalMap[dKey] || 0) + b.duration_minutes / 60;
        studyMins += b.duration_minutes;
      }
      for (const f of fixed) {
        if (f.category === "sleep" || f.category === "meal") continue;
        const dKey = f.start_time.slice(0, 10);
        const sMs = new Date(f.start_time).getTime();
        const eMs = new Date(f.end_time).getTime();
        const hrs = Math.max(0, (eMs - sMs) / 3600000);
        dayTotalMap[dKey] = (dayTotalMap[dKey] || 0) + hrs;
      }

      let maxDay = "";
      let maxHrs = 0;
      for (const [d, h] of Object.entries(dayTotalMap)) {
        if (h > maxHrs) {
          maxHrs = h;
          maxDay = d;
        }
      }

      const studyHrs = studyMins / 60;
      const horizonDays = viewType === "dayGridMonth" ? 30 : 7;
      const openHrs = Math.max(0, horizonDays * 6.0 - studyHrs);
      const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const busiest =
        maxDay && maxHrs > 0
          ? `${dayNames[new Date(maxDay + "T00:00:00").getDay()]} ${maxDay.slice(
              5
            )} (${maxHrs.toFixed(1)}h)`
          : "None yet";

      return {
        dailyStudyHoursMap: map,
        totalStudyHours: studyHrs,
        freeHours: openHrs,
        busiestLabel: busiest,
      };
    }, [activeSource, completedIds, viewType]);

  // Build FullCalendar events array (Scheduled Blocks + Fixed Classes + Greedy Ghost Overlay)
  const fcEvents = useMemo(() => {
    if (!activeSource) return [];
    const list: any[] = [];

    // 1. Fixed University Classes & Busy Slots
    const fixedList: FixedSlotItem[] = [
      ...(activeSource.fixed_slots || []),
      ...(activeSource.busy_slots || []),
    ];
    for (const slot of fixedList) {
      if (slot.category === "sleep") continue;
      const cat = classifyBlockCategory(slot.title, "fixed", slot.category);
      if (!feedVisibility[cat.key]) continue;

      list.push({
        id: `FIXED::${slot.event_id}::${slot.start_time}`,
        title: slot.title,
        start: slot.start_time,
        end: slot.end_time,
        editable: false,
        durationEditable: false,
        classNames: [
          cat.key === "coding" ? "fc-event-coding" : "fc-event-fixed",
        ],
        extendedProps: {
          kind: "fixed",
          rawFixed: slot,
          categoryLabel: cat.label,
        },
      });
    }

    // 2. Actual Scheduled Study & Commitment Blocks (Anti-Greedy Solver)
    const blocks: ScheduledBlockItem[] = activeSource.blocks || [];
    for (const blk of blocks) {
      const cat = classifyBlockCategory(
        blk.title,
        "scheduled",
        "",
        blk.entry_type || ""
      );
      if (!feedVisibility[cat.key]) continue;

      const isCompleted = completedIds.has(blk.block_id);
      const isPinned = pinnedIds.has(blk.block_id);
      list.push({
        id: blk.block_id,
        title: blk.title,
        start: blk.start_time,
        end: blk.end_time,
        editable: true,
        classNames: [
          `fc-event-${cat.key}`,
          isCompleted ? "fc-event-completed" : "",
        ].filter(Boolean),
        extendedProps: {
          kind: "scheduled",
          rawBlock: blk,
          categoryLabel: cat.label,
          isCompleted,
          isPinned,
        },
      });
    }

    // 3. Naive Greedy Ghost Overlay Blocks (when Compare Mode is toggled ON!)
    if (
      compareGreedyOpen &&
      greedyData &&
      greedyData.greedy_blocks &&
      viewType !== "dayGridMonth"
    ) {
      for (const gb of greedyData.greedy_blocks) {
        list.push({
          id: gb.block_id,
          title: gb.title,
          start: gb.start_time,
          end: gb.end_time,
          editable: false,
          durationEditable: false,
          classNames: ["fc-event-greedy-ghost"],
          extendedProps: {
            kind: "greedy_ghost",
            rawGreedy: gb,
          },
        });
      }
    }

    return list;
  }, [
    activeSource,
    feedVisibility,
    completedIds,
    pinnedIds,
    compareGreedyOpen,
    greedyData,
    viewType,
  ]);

  const openInspectorForScheduled = (blk: ScheduledBlockItem) => {
    setSelectedFixed(null);
    setSelectedScheduled(blk);
    setEditTitle(blk.title);
    setEditDate(blk.start_time.slice(0, 10));
    setEditStart(blk.start_time.slice(11, 16));
    setEditDuration(blk.duration_minutes);
    const r =
      typeof blk.recurrence_rule === "string"
        ? blk.recurrence_rule
        : blk.recurrence_rule?.frequency?.toUpperCase() || "NONE";
    setEditRecurrence(r || "NONE");
    setLinkTargetId("");
  };

  // Same-day subsequent tasks for Sequential Task Chaining
  const subsequentSameDayBlocks = useMemo(() => {
    if (!selectedScheduled || !weekData) return [];
    const dayKey = selectedScheduled.start_time.slice(0, 10);
    return (weekData.blocks || [])
      .filter(
        (b) =>
          b.block_id !== selectedScheduled.block_id &&
          b.start_time.slice(0, 10) === dayKey &&
          b.start_time > selectedScheduled.start_time
      )
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
  }, [selectedScheduled, weekData]);

  const handleDateSelect = (selectInfo: DateSelectArg) => {
    selectInfo.view.calendar.unselect();
    const startDt = selectInfo.start;
    const endDt = selectInfo.end;
    const dateIso = toLocalDateIso(startDt);
    const startHHMM =
      viewType === "dayGridMonth"
        ? "09:00"
        : `${pad2(startDt.getHours())}:${pad2(startDt.getMinutes())}`;
    const diffMins = Math.round((endDt.getTime() - startDt.getTime()) / 60000);
    const duration =
      viewType === "dayGridMonth" || diffMins > 360 || diffMins < 15
        ? 60
        : diffMins;

    setNewTitle("");
    setNewImportance(3);
    setNewRecurrence("NONE");
    setCreateModal({
      open: true,
      date: dateIso,
      startTime: startHHMM,
      duration,
    });
  };

  const handleEventClick = (clickInfo: EventClickArg) => {
    const props = clickInfo.event.extendedProps;
    if (props.kind === "greedy_ghost") {
      return;
    }
    if (props.kind === "scheduled" && props.rawBlock) {
      openInspectorForScheduled(props.rawBlock);
    } else if (props.kind === "fixed" && props.rawFixed) {
      setSelectedScheduled(null);
      setSelectedFixed(props.rawFixed);
    }
  };

  const handleEventDropOrResize = async (info: EventDropArg | any) => {
    const props = info.event.extendedProps;
    if (props.kind !== "scheduled" || !props.rawBlock || !info.event.start) {
      info.revert();
      return;
    }
    const blk: ScheduledBlockItem = props.rawBlock;
    const newStart = info.event.start;
    const newEnd =
      info.event.end ||
      new Date(newStart.getTime() + blk.duration_minutes * 60000);
    const durMins = Math.max(
      15,
      Math.round((newEnd.getTime() - newStart.getTime()) / 60000)
    );
    try {
      await onUpdateBlock({
        block_id: blk.block_id,
        task_id: blk.task_id,
        title: blk.title,
        date: toLocalDateIso(newStart),
        start_time: `${pad2(newStart.getHours())}:${pad2(
          newStart.getMinutes()
        )}`,
        duration_minutes: durMins,
      });
    } catch {
      info.revert();
    }
  };

  const handleExternalEventReceive = async (info: any) => {
    const start = info.event.start || new Date();
    const title = info.event.title || "Draft Study Session";
    const poolId = info.event.extendedProps?.poolId;
    const mins = Number(info.event.extendedProps?.durationMinutes || 45);
    // Remove temporary mirror event before backend refresh renders the real block
    info.event.remove();
    const startHHMM =
      viewType === "dayGridMonth"
        ? "auto"
        : `${pad2(start.getHours())}:${pad2(start.getMinutes())}`;
    await onCreateBlock({
      title,
      date: toLocalDateIso(start),
      start_time: startHHMM,
      duration_minutes: mins,
      importance: 3,
      recurrence_rule: "NONE",
      poolIdToRemove: poolId,
    });
  };

  const renderEventContent = (arg: EventContentArg) => {
    const props = arg.event.extendedProps;
    if (props.kind === "greedy_ghost") {
      return (
        <div className="flex h-full flex-col overflow-hidden px-1 py-0.5 leading-tight">
          <div className="flex items-center justify-between gap-1 font-mono text-[9.5px] font-bold uppercase">
            <span className="truncate">{arg.timeText}</span>
            <span className="rounded bg-orange-500/20 px-1 text-[8.5px]">
              GREEDY
            </span>
          </div>
          <div className="truncate text-[11px] font-semibold">
            {props.rawGreedy?.raw_title || arg.event.title}
          </div>
        </div>
      );
    }

    const blk: ScheduledBlockItem | undefined = props.rawBlock;
    const isShort = blk && blk.duration_minutes < 45;

    return (
      <div
        title={`${arg.event.title}${
          blk?.priority_score ? ` · Priority P(t)=${blk.priority_score.toFixed(1)}` : ""
        }`}
        className="flex h-full flex-col justify-start overflow-hidden px-1.5 py-0.5 leading-tight"
      >
        {!isShort && (
          <div className="flex items-center justify-between gap-1 font-mono text-[10px] opacity-85">
            <span className="truncate">{arg.timeText}</span>
            <span className="flex shrink-0 items-center gap-0.5">
              {props.kind === "fixed" && <Lock className="h-2.5 w-2.5" />}
              {props.isPinned && <Pin className="h-2.5 w-2.5" />}
              {props.isCompleted && <Check className="h-2.5 w-2.5" />}
              {blk?.group_id && (
                <span className="rounded bg-black/15 px-1 text-[8.5px] font-bold">
                  #{blk.group_order || 1}
                </span>
              )}
              {blk?.recurrence_rule && blk.recurrence_rule !== "NONE" && (
                <Repeat className="h-2.5 w-2.5" />
              )}
            </span>
          </div>
        )}
        <div className="truncate text-[11.5px] font-semibold">
          {arg.event.title}
        </div>
        {blk && blk.duration_minutes >= 90 && blk.priority_score ? (
          <div className="mt-auto pt-0.5 font-mono text-[9.5px] opacity-75">
            P(t) = {Number(blk.priority_score).toFixed(1)} · +15m break
          </div>
        ) : null}
      </div>
    );
  };

  const periodSubtitle =
    viewType === "dayGridMonth"
      ? `${FULL_MONTHS[monthCursor.month - 1]} ${monthCursor.year}`
      : `${weekStart} – ${addDaysIso(weekStart, 6)}`;

  const zoomPercent = Math.round((slotZoomPx / 28) * 100);

  return (
    <main
      onWheel={(e) => {
        if ((e.ctrlKey || e.metaKey) && viewType === "timeGridWeek") {
          e.preventDefault();
          onAdjustZoom(e.deltaY < 0 ? 3 : -3);
        }
      }}
      style={
        {
          "--fc-slot-height": `${slotZoomPx}px`,
        } as React.CSSProperties
      }
      className="flex min-w-0 flex-1 flex-col gap-3.5 bg-background p-4 sm:p-5"
    >
      {/* 1. Compact KPI Summary Strip + Greedy vs. Anti-Greedy Benchmark Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border bg-card px-3.5 py-2 shadow-sm">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#2383E2]" />
            <span className="text-muted-foreground">
              {language === "vi" ? "Giờ tự học:" : "Scheduled Study:"}
            </span>
            <strong className="font-mono font-semibold text-foreground">
              {totalStudyHours.toFixed(1)}h
            </strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-muted-foreground">
              {language === "vi" ? "Giờ trống:" : "Open Capacity:"}
            </span>
            <strong className="font-mono font-semibold text-foreground">
              {freeHours.toFixed(1)}h
            </strong>
          </div>
          <div className="hidden items-center gap-1.5 sm:flex">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            <span className="text-muted-foreground">
              {language === "vi" ? "Bận nhất:" : "Busiest Day:"}
            </span>
            <strong className="font-mono font-semibold text-foreground">
              {busiestLabel}
            </strong>
          </div>
          <div className="hidden items-center gap-1 text-[11px] text-muted-foreground lg:flex">
            <span>Zoom:</span>
            <strong className="font-mono text-foreground">{zoomPercent}%</strong>
            <span>(Ctrl+Scroll)</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={compareGreedyOpen ? "default" : "outline"}
            size="sm"
            onClick={onToggleCompareGreedy}
            className={cn(
              "h-7 gap-1.5 text-xs",
              compareGreedyOpen && "shadow-sm"
            )}
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>
              {compareGreedyOpen
                ? "Comparing: Greedy vs. Anti-Greedy"
                : "Compare: Greedy vs. Anti-Greedy"}
            </span>
          </Button>

          <button
            type="button"
            onClick={onOpenStatsTab}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <span>{language === "vi" ? "Xem Thống kê" : "Full Stats"}</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* 2. Collapsible Greedy vs. Anti-Greedy Algorithm Benchmark Panel */}
      <GreedyComparisonPanel
        open={compareGreedyOpen}
        onClose={onToggleCompareGreedy}
        data={greedyData}
        loading={greedyLoading}
        onSeedDemoWeek={onSeedGreedyDemo}
        seeding={seedingDemo}
      />

      {/* 3. Calendar Navigation & Segmented View Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {viewType === "dayGridMonth"
              ? language === "vi"
                ? "Lịch tháng"
                : "Monthly Calendar"
              : viewType === "listWeek"
              ? language === "vi"
                ? "Danh sách công việc"
                : "Weekly Agenda"
              : language === "vi"
              ? "Thời khóa biểu tuần"
              : "Weekly Timetable"}
          </h2>
          <p className="font-mono text-xs text-muted-foreground">
            {periodSubtitle} · Click and drag any empty slot to create a task
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {completedIds.size > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={onClearCompleted}
              className="h-7 text-xs"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span>Clear Completed</span>
            </Button>
          )}

          {hiddenFixedCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={onRestoreFixedSlots}
              className="h-7 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restore Slots ({hiddenFixedCount})</span>
            </Button>
          )}

          <div className="inline-flex items-center rounded-md border bg-card p-0.5 shadow-sm">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onNavigatePeriod("prev")}
              aria-label="Previous period"
              className="h-6 px-2"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onNavigatePeriod("today")}
              className="h-6 px-2.5 font-medium"
            >
              {language === "vi" ? "Hôm nay" : "Today"}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onNavigatePeriod("next")}
              aria-label="Next period"
              className="h-6 px-2"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          {/* 3-Way View Switcher: Week | Month | Agenda */}
          <div
            role="tablist"
            aria-label="Calendar View Mode"
            className="inline-flex items-center rounded-md border bg-muted/60 p-0.5"
          >
            {(
              [
                {
                  id: "timeGridWeek",
                  label: language === "vi" ? "Tuần" : "Week",
                  shortcut: "W",
                },
                {
                  id: "dayGridMonth",
                  label: language === "vi" ? "Tháng" : "Month",
                  shortcut: "M",
                },
                {
                  id: "listWeek",
                  label: language === "vi" ? "Danh sách" : "Agenda",
                  shortcut: "A",
                },
              ] as const
            ).map((v) => {
              const active = viewType === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  title={`Shortcut: ${v.shortcut}`}
                  onClick={() => onChangeViewType(v.id)}
                  className={cn(
                    "rounded px-2.5 py-1 text-xs font-medium transition-all",
                    active
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {v.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. FullCalendar v6 Canvas */}
      <div className="min-h-[600px] flex-1 rounded-xl border bg-card p-2 shadow-sm">
        <FullCalendar
          ref={calendarRef}
          plugins={[
            timeGridPlugin,
            dayGridPlugin,
            listPlugin,
            interactionPlugin,
          ]}
          initialView={viewType}
          initialDate={weekStart}
          firstDay={1}
          headerToolbar={false}
          allDaySlot={false}
          slotMinTime="00:00:00"
          slotMaxTime="24:00:00"
          scrollTime="07:00:00"
          slotDuration="00:30:00"
          snapDuration="00:15:00"
          nowIndicator={true}
          selectable={true}
          selectMirror={true}
          editable={true}
          droppable={true}
          dayMaxEvents={3}
          height="calc(100vh - 235px)"
          events={fcEvents}
          select={handleDateSelect}
          eventClick={handleEventClick}
          eventDrop={handleEventDropOrResize}
          eventResize={handleEventDropOrResize}
          eventReceive={handleExternalEventReceive}
          eventContent={renderEventContent}
          dayHeaderContent={(args) => {
            if (args.view.type !== "timeGridWeek") {
              return args.text;
            }
            const dIso = toLocalDateIso(args.date);
            const studyHrs = dailyStudyHoursMap[dIso] || 0;
            const pct = Math.min(100, Math.round((studyHrs / 6.0) * 100));
            const barColor =
              studyHrs > 5.5
                ? "bg-rose-500"
                : studyHrs > 4.0
                ? "bg-amber-500"
                : "bg-[#2383E2]";
            return (
              <div className="flex w-full flex-col items-center gap-1 px-1">
                <div className="flex w-full items-center justify-between text-xs">
                  <span className="font-semibold">{args.text}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {studyHrs.toFixed(1)}h/6h
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn("h-full rounded-full transition-all", barColor)}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          }}
        />
      </div>

      {/* 5. Quick-Create Task Dialog (from Click-and-Drag on Grid) */}
      <Dialog
        open={createModal.open}
        onOpenChange={(open) => setCreateModal((prev) => ({ ...prev, open }))}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Scheduled Session</DialogTitle>
            <DialogDescription>
              {createModal.date} at {createModal.startTime} (
              {createModal.duration} mins)
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newTitle.trim()) return;
              const modalSnap = { ...createModal };
              setCreateModal((p) => ({ ...p, open: false }));
              await onCreateBlock({
                title: newTitle.trim(),
                date: modalSnap.date,
                start_time: modalSnap.startTime,
                duration_minutes: modalSnap.duration,
                importance: newImportance,
                recurrence_rule: newRecurrence,
              });
            }}
            className="space-y-3 pt-1 text-xs"
          >
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">
                Task Title
              </label>
              <input
                type="text"
                required
                autoFocus
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g., Linear Algebra Problem Set or Go Swim"
                className="w-full rounded-md border bg-background px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-ring"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Date</label>
                <input
                  type="date"
                  value={createModal.date}
                  onChange={(e) =>
                    setCreateModal((p) => ({ ...p, date: e.target.value }))
                  }
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">
                  Start Time
                </label>
                <input
                  type="time"
                  step={900}
                  value={createModal.startTime}
                  onChange={(e) =>
                    setCreateModal((p) => ({ ...p, startTime: e.target.value }))
                  }
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">
                  Duration
                </label>
                <select
                  value={createModal.duration}
                  onChange={(e) =>
                    setCreateModal((p) => ({
                      ...p,
                      duration: Number(e.target.value),
                    }))
                  }
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-xs"
                >
                  <option value={15}>15m</option>
                  <option value={30}>30m</option>
                  <option value={45}>45m</option>
                  <option value={60}>60m (1h)</option>
                  <option value={90}>90m (1.5h)</option>
                  <option value={120}>120m (2h)</option>
                  <option value={180}>180m (3h)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">
                  Priority
                </label>
                <select
                  value={newImportance}
                  onChange={(e) => setNewImportance(Number(e.target.value))}
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-xs"
                >
                  <option value={2}>Low</option>
                  <option value={3}>Medium</option>
                  <option value={4}>High</option>
                  <option value={5}>Urgent</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">
                  Repeat
                </label>
                <select
                  value={newRecurrence}
                  onChange={(e) => setNewRecurrence(e.target.value)}
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-xs"
                >
                  <option value="NONE">None</option>
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateModal((p) => ({ ...p, open: false }))}
              >
                Cancel
              </Button>
              <Button type="submit">
                <Plus className="h-3.5 w-3.5" />
                <span>Save Session</span>
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* 6. Scheduled Block Inspector, Explainability & Full CRUD Dialog */}
      <Dialog
        open={Boolean(selectedScheduled)}
        onOpenChange={(open) => {
          if (!open) setSelectedScheduled(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {selectedScheduled && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-1.5 pb-1">
                  <Badge variant="blue" className="font-mono">
                    {formatTimeRange(
                      selectedScheduled.start_time,
                      selectedScheduled.end_time
                    )}
                  </Badge>
                  {selectedScheduled.priority_score ? (
                    <Badge variant="outline" className="font-mono">
                      Priority P(t) ={" "}
                      {Number(selectedScheduled.priority_score).toFixed(1)}
                    </Badge>
                  ) : null}
                  {selectedScheduled.group_id && (
                    <Badge variant="violet" className="font-mono">
                      Chain #{selectedScheduled.group_order || 1}
                    </Badge>
                  )}
                </div>
                <DialogTitle>{selectedScheduled.title}</DialogTitle>
                <DialogDescription>
                  Anti-Greedy verified slot · +15m cognitive recovery buffer
                  preserved
                </DialogDescription>
              </DialogHeader>

              {/* Quick Productivity Action Strip */}
              <div className="grid grid-cols-3 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onStartFocusMode(selectedScheduled);
                    setSelectedScheduled(null);
                  }}
                >
                  <Play className="h-3.5 w-3.5 text-primary" />
                  <span>Focus HUD</span>
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await onTogglePinBlock(selectedScheduled);
                    setSelectedScheduled(null);
                  }}
                >
                  <Pin className="h-3.5 w-3.5 text-amber-500" />
                  <span>
                    {pinnedIds.has(selectedScheduled.block_id) ? "Pinned" : "Pin Slot"}
                  </span>
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await onToggleCompleteBlock(selectedScheduled);
                    setSelectedScheduled(null);
                  }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  <span>
                    {completedIds.has(selectedScheduled.block_id)
                      ? "Completed"
                      : "Complete"}
                  </span>
                </Button>
              </div>

              {/* Edit Form */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!editTitle.trim()) return;
                  await onUpdateBlock({
                    block_id: selectedScheduled.block_id,
                    task_id: selectedScheduled.task_id,
                    title: editTitle.trim(),
                    date: editDate,
                    start_time: editStart,
                    duration_minutes: editDuration,
                    recurrence_rule: editRecurrence,
                    scope: "this",
                  });
                  setSelectedScheduled(null);
                }}
                className="space-y-2.5 border-t pt-3 text-xs"
              >
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Title
                  </label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">
                      Date
                    </label>
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="w-full rounded-md border bg-background px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">
                      Start
                    </label>
                    <input
                      type="time"
                      step={900}
                      value={editStart}
                      onChange={(e) => setEditStart(e.target.value)}
                      className="w-full rounded-md border bg-background px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">
                      Mins
                    </label>
                    <input
                      type="number"
                      min={15}
                      max={720}
                      step={15}
                      value={editDuration}
                      onChange={(e) => setEditDuration(Number(e.target.value))}
                      className="w-full rounded-md border bg-background px-2 py-1.5 text-xs"
                    />
                  </div>
                </div>

                {/* Sequential Task Chain Controls */}
                <div className="rounded-lg border bg-muted/35 p-2.5">
                  <div className="mb-1.5 font-medium text-foreground">
                    Sequential Task Chain (Ripple Shift)
                  </div>
                  {selectedScheduled.group_id ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={async () => {
                        await onUnlinkBlock(selectedScheduled.block_id);
                        setSelectedScheduled(null);
                      }}
                    >
                      <Unlink className="h-3 w-3" />
                      <span>
                        Unlink from Chain ({selectedScheduled.group_id})
                      </span>
                    </Button>
                  ) : subsequentSameDayBlocks.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      No subsequent sessions scheduled later on this day to link
                      forward.
                    </p>
                  ) : (
                    <div className="flex gap-1.5">
                      <select
                        value={linkTargetId}
                        onChange={(e) => setLinkTargetId(e.target.value)}
                        className="min-w-0 flex-1 rounded border bg-card px-2 py-1 text-xs"
                      >
                        <option value="">Select next task today...</option>
                        {subsequentSameDayBlocks.map((b) => (
                          <option key={b.block_id} value={b.block_id}>
                            {b.start_time.slice(11, 16)} · {b.title}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={!linkTargetId}
                        onClick={async () => {
                          if (!linkTargetId) return;
                          await onLinkBlocks(
                            selectedScheduled.block_id,
                            linkTargetId,
                            selectedScheduled.group_id
                          );
                          setSelectedScheduled(null);
                        }}
                      >
                        <Link2 className="h-3 w-3" />
                        <span>Link</span>
                      </Button>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t pt-3">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={async () => {
                        await onDeleteBlock(selectedScheduled, "single");
                        setSelectedScheduled(null);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </Button>
                    {selectedScheduled.series_id && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          await onDeleteBlock(selectedScheduled, "series_all");
                          setSelectedScheduled(null);
                        }}
                      >
                        Delete Series
                      </Button>
                    )}
                  </div>

                  <Button type="submit" size="sm">
                    Save Changes
                  </Button>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 7. Fixed University Class / Routine Slot Inspector Dialog */}
      <Dialog
        open={Boolean(selectedFixed)}
        onOpenChange={(open) => {
          if (!open) setSelectedFixed(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          {selectedFixed && (
            <>
              <DialogHeader>
                <div className="pb-1">
                  <Badge variant="secondary" className="font-mono">
                    <Lock className="h-3 w-3" />
                    Fixed Schedule ·{" "}
                    {formatTimeRange(
                      selectedFixed.start_time,
                      selectedFixed.end_time
                    )}
                  </Badge>
                </div>
                <DialogTitle>{selectedFixed.title}</DialogTitle>
                <DialogDescription>
                  University classes and fixed commitments are never overlapped
                  by the scheduling solver.
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-col gap-2 pt-2">
                <Button
                  variant="default"
                  size="sm"
                  onClick={() => {
                    const endIso = selectedFixed.end_time;
                    setSelectedFixed(null);
                    setNewTitle("");
                    setCreateModal({
                      open: true,
                      date: endIso.slice(0, 10),
                      startTime: endIso.slice(11, 16),
                      duration: 60,
                    });
                  }}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>Schedule Study Right After</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await onSkipFixedSlot(selectedFixed);
                    setSelectedFixed(null);
                  }}
                >
                  <span>Skip / Hide for This Week</span>
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
};
