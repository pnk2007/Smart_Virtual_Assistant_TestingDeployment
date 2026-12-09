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
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FlaskConical,
  GitBranch,
  Link2,
  Lock,
  Pin,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  ShieldCheck,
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
import type { FeedVisibility } from "@/components/LeftNavigatorRail";
import {
  classifyBlockCategory,
  cn,
  formatTimeRange,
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

interface CalendarStageProps {
  language: "en" | "vi";
  weekStart: string;
  monthCursor: { year: number; month: number };
  viewType: CalendarViewType;
  onChangeViewType: (v: CalendarViewType) => void;
  onNavigatePeriod: (dir: "prev" | "today" | "next") => void;
  weekData: WeekScheduleData | null;
  monthData: any | null;
  feedVisibility: FeedVisibility;
  pinnedIds: Set<string>;
  completedIds: Set<string>;
  hiddenFixedCount: number;
  slotZoomPx: number;
  onAdjustZoom: (delta: number) => void;
  // Greedy diff overlay
  showGreedyGhost: boolean;
  onToggleGreedyGhost: () => void;
  greedyData: GreedyComparisonResponse | null;
  onSeedGreedyDemo: () => void;
  seedingDemo: boolean;
  onOpenLab: () => void;
  // Layout resize triggers & scheduler luminance state
  leftCollapsed: boolean;
  rightOpen: boolean;
  boardGlowPhase: "idle" | "active" | "settling";
  // CRUD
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
  onLinkBlocks: (
    firstId: string,
    secondId: string,
    groupId?: string | null
  ) => Promise<void>;
  onUnlinkBlock: (blockId: string) => Promise<void>;
  onStartFocusMode: (blk: ScheduledBlockItem) => void;
  onSkipFixedSlot: (slot: FixedSlotItem) => Promise<void>;
  onRestoreFixedSlots: () => Promise<void>;
}

const MONTH_NAMES = [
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

export const CalendarStage: React.FC<CalendarStageProps> = ({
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
  showGreedyGhost,
  onToggleGreedyGhost,
  greedyData,
  onSeedGreedyDemo,
  seedingDemo,
  onOpenLab,
  leftCollapsed,
  rightOpen,
  boardGlowPhase,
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
}) => {
  const calendarRef = useRef<FullCalendar | null>(null);

  // Quick-Create Dialog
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

  // Slot Inspector Dialog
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

  useEffect(() => {
    const api = calendarRef.current?.getApi();
    if (!api) return;
    if (api.view.type !== viewType) {
      api.changeView(viewType);
    }
    if (viewType === "dayGridMonth") {
      api.gotoDate(`${monthCursor.year}-${pad2(monthCursor.month)}-01`);
    } else {
      api.gotoDate(weekStart);
    }
  }, [viewType, weekStart, monthCursor]);

  useEffect(() => {
    const id = setTimeout(() => {
      calendarRef.current?.getApi().updateSize();
    }, 240);
    return () => clearTimeout(id);
  }, [leftCollapsed, rightOpen, showGreedyGhost]);

  const activeSource =
    viewType === "dayGridMonth" && monthData ? monthData : weekData;

  const { dailyStudyMap, totalStudyHours } = useMemo(() => {
    const map: Record<string, number> = {};
    let mins = 0;
    for (const b of (activeSource?.blocks || []) as ScheduledBlockItem[]) {
      if (completedIds.has(b.block_id)) continue;
      const dKey = b.start_time.slice(0, 10);
      map[dKey] = (map[dKey] || 0) + b.duration_minutes / 60;
      mins += b.duration_minutes;
    }
    return { dailyStudyMap: map, totalStudyHours: mins / 60 };
  }, [activeSource, completedIds]);

  const fcEvents = useMemo(() => {
    if (!activeSource) return [];
    const list: any[] = [];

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
        extendedProps: { kind: "fixed", rawFixed: slot },
      });
    }

    for (const blk of (activeSource.blocks || []) as ScheduledBlockItem[]) {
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
          isCompleted,
          isPinned,
        },
      });
    }

    if (
      showGreedyGhost &&
      greedyData?.greedy_blocks &&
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
          extendedProps: { kind: "greedy_ghost", rawGreedy: gb },
        });
      }
    }

    return list;
  }, [
    activeSource,
    feedVisibility,
    completedIds,
    pinnedIds,
    showGreedyGhost,
    greedyData,
    viewType,
  ]);

  const openInspector = (blk: ScheduledBlockItem) => {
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

  // Find exact PriorityQueue breakdown for the inspected task if available
  const inspectedPriorityInfo = useMemo(() => {
    if (!selectedScheduled || !greedyData?.priority_queue) return null;
    return (
      greedyData.priority_queue.find(
        (p) => p.task_id === selectedScheduled.task_id
      ) || null
    );
  }, [selectedScheduled, greedyData]);

  const handleDateSelect = (sel: DateSelectArg) => {
    sel.view.calendar.unselect();
    const s = sel.start;
    const e = sel.end;
    const diffMins = Math.round((e.getTime() - s.getTime()) / 60000);
    setNewTitle("");
    setNewImportance(3);
    setNewRecurrence("NONE");
    setCreateModal({
      open: true,
      date: toLocalDateIso(s),
      startTime:
        viewType === "dayGridMonth"
          ? "09:00"
          : `${pad2(s.getHours())}:${pad2(s.getMinutes())}`,
      duration:
        viewType === "dayGridMonth" || diffMins > 360 || diffMins < 15
          ? 60
          : diffMins,
    });
  };

  const handleEventClick = (info: EventClickArg) => {
    const p = info.event.extendedProps;
    if (p.kind === "greedy_ghost") {
      onOpenLab();
      return;
    }
    if (p.kind === "scheduled" && p.rawBlock) {
      openInspector(p.rawBlock);
    } else if (p.kind === "fixed" && p.rawFixed) {
      setSelectedScheduled(null);
      setSelectedFixed(p.rawFixed);
    }
  };

  const handleDropOrResize = async (info: EventDropArg | any) => {
    const p = info.event.extendedProps;
    if (p.kind !== "scheduled" || !p.rawBlock || !info.event.start) {
      info.revert();
      return;
    }
    const blk: ScheduledBlockItem = p.rawBlock;
    const ns = info.event.start;
    const ne =
      info.event.end || new Date(ns.getTime() + blk.duration_minutes * 60000);
    const dur = Math.max(15, Math.round((ne.getTime() - ns.getTime()) / 60000));
    try {
      await onUpdateBlock({
        block_id: blk.block_id,
        task_id: blk.task_id,
        title: blk.title,
        date: toLocalDateIso(ns),
        start_time: `${pad2(ns.getHours())}:${pad2(ns.getMinutes())}`,
        duration_minutes: dur,
      });
    } catch {
      info.revert();
    }
  };

  const handleExternalReceive = async (info: any) => {
    const s = info.event.start || new Date();
    const title = info.event.title || "Study Task";
    const poolId = info.event.extendedProps?.poolId;
    const mins = Number(info.event.extendedProps?.durationMinutes || 60);
    info.event.remove();
    await onCreateBlock({
      title,
      date: toLocalDateIso(s),
      start_time:
        viewType === "dayGridMonth"
          ? "auto"
          : `${pad2(s.getHours())}:${pad2(s.getMinutes())}`,
      duration_minutes: mins,
      importance: 3,
      recurrence_rule: "NONE",
      poolIdToRemove: poolId,
    });
  };

  const renderEventContent = (arg: EventContentArg) => {
    const p = arg.event.extendedProps;
    if (p.kind === "greedy_ghost") {
      return (
        <div className="flex h-full flex-col overflow-hidden px-1.5 py-0.5 leading-tight">
          <div className="flex items-center justify-between gap-1 font-mono text-[9px] font-bold uppercase">
            <span className="truncate">{arg.timeText}</span>
            <span>GREEDY</span>
          </div>
          <div className="truncate text-[11px] font-medium">
            {p.rawGreedy?.raw_title || arg.event.title}
          </div>
        </div>
      );
    }

    const blk: ScheduledBlockItem | undefined = p.rawBlock;
    const isShort = blk && blk.duration_minutes < 45;

    return (
      <div className="flex h-full flex-col justify-start overflow-hidden px-1.5 py-0.5 leading-tight">
        {!isShort && (
          <div className="flex items-center justify-between gap-1 font-mono text-[10px] opacity-80">
            <span className="truncate">{arg.timeText}</span>
            <span className="flex shrink-0 items-center gap-0.5">
              {p.kind === "fixed" && <Lock className="h-2.5 w-2.5" />}
              {p.isPinned && <Pin className="h-2.5 w-2.5" />}
              {p.isCompleted && <Check className="h-2.5 w-2.5" />}
              {blk?.group_id && (
                <span className="rounded bg-black/10 px-1 text-[8.5px] font-bold">
                  #{blk.group_order || 1}
                </span>
              )}
              {blk?.recurrence_rule && blk.recurrence_rule !== "NONE" && (
                <Repeat className="h-2.5 w-2.5" />
              )}
            </span>
          </div>
        )}
        <div className="truncate text-[11.5px] font-semibold tracking-tight">
          {arg.event.title}
        </div>
        {blk && blk.duration_minutes >= 90 && blk.priority_score ? (
          <div className="mt-auto pt-0.5 font-mono text-[9.5px] opacity-70">
            P={Number(blk.priority_score).toFixed(0)} · +15m break
          </div>
        ) : null}
      </div>
    );
  };

  const headerDateObj = new Date(weekStart + "T00:00:00");
  const titleMonthYear =
    viewType === "dayGridMonth"
      ? `${MONTH_NAMES[monthCursor.month - 1]} ${monthCursor.year}`
      : `${MONTH_NAMES[headerDateObj.getMonth()]} ${headerDateObj.getFullYear()}`;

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
      className="flex min-w-0 flex-1 flex-col bg-background"
    >
      {/* Slim 44px Notion-Calendar Sub-Toolbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-4">
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center rounded-md border bg-card p-0.5">
            <button
              type="button"
              onClick={() => onNavigatePeriod("prev")}
              aria-label="Previous"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigatePeriod("today")}
              className="rounded px-2 py-0.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              {language === "vi" ? "Hôm nay" : "Today"}
            </button>
            <button
              type="button"
              onClick={() => onNavigatePeriod("next")}
              aria-label="Next"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <h2 className="text-sm font-semibold tracking-tight text-foreground sm:text-base">
            {titleMonthYear}
          </h2>

          <Badge
            variant="secondary"
            className="hidden font-mono text-[10.5px] font-normal sm:inline-flex"
          >
            {totalStudyHours.toFixed(1)}h planned
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          {/* Clean Greedy Ghost Overlay Pill + Quick Demo Trigger */}
          <div className="hidden items-center gap-1 md:flex">
            <Button
              variant={showGreedyGhost ? "default" : "outline"}
              size="xs"
              onClick={onToggleGreedyGhost}
              className={cn(
                "h-7 gap-1.5 px-2.5 text-xs",
                showGreedyGhost &&
                  "bg-orange-600 text-white hover:bg-orange-600/90"
              )}
            >
              <GitBranch className="h-3 w-3" />
              <span>
                {showGreedyGhost ? "Greedy Ghost: ON" : "Compare Greedy"}
              </span>
              {showGreedyGhost &&
                greedyData?.has_tasks &&
                greedyData.metrics.variance_reduction_pct > 0 && (
                  <span className="rounded bg-white/20 px-1 font-mono text-[10px]">
                    -{greedyData.metrics.variance_reduction_pct}% var
                  </span>
                )}
            </Button>

            {showGreedyGhost && !greedyData?.has_tasks && (
              <Button
                variant="outline"
                size="xs"
                disabled={seedingDemo}
                onClick={onSeedGreedyDemo}
                className="h-7 border-orange-500/40 text-xs text-orange-600 dark:text-orange-300"
              >
                <FlaskConical className="h-3 w-3" />
                <span>{seedingDemo ? "Seeding..." : "Load Demo Week"}</span>
              </Button>
            )}

            {showGreedyGhost && greedyData?.has_tasks && (
              <button
                type="button"
                onClick={onOpenLab}
                className="inline-flex items-center gap-0.5 px-1.5 text-[11px] font-medium text-primary hover:underline"
              >
                <span>Charts</span>
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </div>

          {completedIds.size > 0 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={onClearCompleted}
              className="h-7 text-xs text-muted-foreground"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span className="hidden lg:inline">Clear Done</span>
            </Button>
          )}

          {hiddenFixedCount > 0 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={onRestoreFixedSlots}
              className="h-7 text-xs text-muted-foreground"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Restore</span>
            </Button>
          )}

          {/* Segmented Week | Month | Agenda */}
          <div
            role="tablist"
            className="inline-flex items-center rounded-md border bg-muted/60 p-0.5"
          >
            {(
              [
                {
                  id: "timeGridWeek",
                  label: language === "vi" ? "Tuần" : "Week",
                },
                {
                  id: "dayGridMonth",
                  label: language === "vi" ? "Tháng" : "Month",
                },
                {
                  id: "listWeek",
                  label: language === "vi" ? "Danh sách" : "Agenda",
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
                  onClick={() => onChangeViewType(v.id)}
                  className={cn(
                    "rounded px-2.5 py-0.5 text-xs font-medium transition-all",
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

      {/* Flush Edge-to-Edge FullCalendar Canvas with Scheduler Luminance Surge & Slow Settle */}
      <div
        className={cn(
          "calendar-board-shell min-h-0 flex-1",
          boardGlowPhase === "active" && "is-scheduling-active",
          boardGlowPhase === "settling" && "is-scheduling-settling"
        )}
      >
        {boardGlowPhase === "active" && (
          <div className="scheduler-sweep-bar" aria-hidden="true" />
        )}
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
          scrollTime="07:30:00"
          slotDuration="00:30:00"
          snapDuration="00:15:00"
          nowIndicator={true}
          selectable={true}
          selectMirror={true}
          editable={true}
          droppable={true}
          dayMaxEvents={3}
          height="calc(100vh - 92px)"
          events={fcEvents}
          select={handleDateSelect}
          eventClick={handleEventClick}
          eventDrop={handleDropOrResize}
          eventResize={handleDropOrResize}
          eventReceive={handleExternalReceive}
          eventContent={renderEventContent}
          dayHeaderContent={(args) => {
            if (args.view.type !== "timeGridWeek") {
              return args.text;
            }
            const dIso = toLocalDateIso(args.date);
            const isToday = dIso === toLocalDateIso();
            const studyHrs = dailyStudyMap[dIso] || 0;
            const pct = Math.min(100, Math.round((studyHrs / 6.0) * 100));
            const dayShort = args.date.toLocaleDateString("en-US", {
              weekday: "short",
            });
            return (
              <div className="flex w-full flex-col gap-1 px-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs">
                    <span className="font-medium text-muted-foreground">
                      {dayShort}
                    </span>
                    <span
                      className={cn(
                        "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-semibold tabular-nums",
                        isToday
                          ? "bg-primary text-primary-foreground"
                          : "text-foreground"
                      )}
                    >
                      {args.date.getDate()}
                    </span>
                  </span>
                  {studyHrs > 0 && (
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {studyHrs.toFixed(1)}h
                    </span>
                  )}
                </div>
                <div className="h-0.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      studyHrs > 5.5
                        ? "bg-rose-500"
                        : studyHrs > 4.0
                        ? "bg-amber-500"
                        : "bg-primary"
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          }}
        />
      </div>

      {/* Quick-Create Session Dialog */}
      <Dialog
        open={createModal.open}
        onOpenChange={(open) => setCreateModal((p) => ({ ...p, open }))}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New Scheduled Block</DialogTitle>
            <DialogDescription>
              {createModal.date} · {createModal.startTime} (
              {createModal.duration} mins)
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newTitle.trim()) return;
              const snap = { ...createModal };
              setCreateModal((p) => ({ ...p, open: false }));
              await onCreateBlock({
                title: newTitle.trim(),
                date: snap.date,
                start_time: snap.startTime,
                duration_minutes: snap.duration,
                importance: newImportance,
                recurrence_rule: newRecurrence,
              });
            }}
            className="space-y-3 pt-1 text-xs"
          >
            <input
              type="text"
              required
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Session title (e.g., Linear Algebra Prep)"
              className="w-full rounded-md border bg-background px-3 py-2 text-xs outline-none focus:border-primary"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                type="date"
                value={createModal.date}
                onChange={(e) =>
                  setCreateModal((p) => ({ ...p, date: e.target.value }))
                }
                className="rounded-md border bg-background px-2 py-1.5 text-xs"
              />
              <input
                type="time"
                step={900}
                value={createModal.startTime}
                onChange={(e) =>
                  setCreateModal((p) => ({ ...p, startTime: e.target.value }))
                }
                className="rounded-md border bg-background px-2 py-1.5 text-xs"
              />
              <select
                value={createModal.duration}
                onChange={(e) =>
                  setCreateModal((p) => ({
                    ...p,
                    duration: Number(e.target.value),
                  }))
                }
                className="rounded-md border bg-background px-2 py-1.5 text-xs"
              >
                <option value={30}>30m</option>
                <option value={45}>45m</option>
                <option value={60}>1h</option>
                <option value={90}>1.5h</option>
                <option value={120}>2h</option>
                <option value={180}>3h</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newImportance}
                onChange={(e) => setNewImportance(Number(e.target.value))}
                className="rounded-md border bg-background px-2 py-1.5 text-xs"
              >
                <option value={2}>Low Priority</option>
                <option value={3}>Medium Priority</option>
                <option value={4}>High Priority</option>
                <option value={5}>Urgent Priority</option>
              </select>
              <select
                value={newRecurrence}
                onChange={(e) => setNewRecurrence(e.target.value)}
                className="rounded-md border bg-background px-2 py-1.5 text-xs"
              >
                <option value="NONE">Does not repeat</option>
                <option value="DAILY">Repeat Daily</option>
                <option value="WEEKLY">Repeat Weekly</option>
              </select>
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
                <span>Create Block</span>
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Explainable Slot Inspector & Block Editor Dialog */}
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
                      P(t) ={" "}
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
                  Zero-conflict placement with +15m cognitive recovery buffer.
                </DialogDescription>
              </DialogHeader>

              {/* "Why This Slot?" Algorithmic Breakdown Box */}
              <div className="rounded-lg border bg-muted/40 p-2.5 text-[11px]">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                  <span>Why the Solver Chose This Slot</span>
                </div>
                {inspectedPriorityInfo ? (
                  <div className="space-y-1 text-muted-foreground">
                    <div className="font-mono text-[10.5px]">
                      P(t) = 0.35&middot;I({inspectedPriorityInfo.importance_term}
                      ) + 0.15&middot;E({inspectedPriorityInfo.effort_term}) +
                      0.50&middot;U({inspectedPriorityInfo.urgency_term}) ={" "}
                      <strong className="text-foreground">
                        {inspectedPriorityInfo.priority_score}
                      </strong>
                    </div>
                    <div>
                      {inspectedPriorityInfo.anti_greedy_paced
                        ? "Anti-Greedy pacing spread chunks across days (max 1–2 sessions/day) to avoid burnout."
                        : "Placed in earliest conflict-free working window respecting 6.0h daily cap."}
                    </div>
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    Verified 0 overlaps against fixed lectures · Max 6.0h daily
                    cap · 15-minute post-session recovery break.
                  </p>
                )}
              </div>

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
                  <span>Focus</span>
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
                    {pinnedIds.has(selectedScheduled.block_id)
                      ? "Pinned"
                      : "Pin"}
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
                      ? "Reopen"
                      : "Done"}
                  </span>
                </Button>
              </div>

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
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="rounded-md border bg-background px-2 py-1.5 text-xs"
                  />
                  <input
                    type="time"
                    step={900}
                    value={editStart}
                    onChange={(e) => setEditStart(e.target.value)}
                    className="rounded-md border bg-background px-2 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    min={15}
                    max={720}
                    step={15}
                    value={editDuration}
                    onChange={(e) => setEditDuration(Number(e.target.value))}
                    className="rounded-md border bg-background px-2 py-1.5 text-xs"
                  />
                </div>

                {/* Task Chaining */}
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
                    <span>Unlink Sequence ({selectedScheduled.group_id})</span>
                  </Button>
                ) : (
                  subsequentSameDayBlocks.length > 0 && (
                    <div className="flex gap-1.5">
                      <select
                        value={linkTargetId}
                        onChange={(e) => setLinkTargetId(e.target.value)}
                        className="min-w-0 flex-1 rounded border bg-background px-2 py-1 text-xs"
                      >
                        <option value="">Link forward to next task...</option>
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
                  )
                )}

                <div className="flex items-center justify-between border-t pt-3">
                  <div className="flex gap-1.5">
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

      {/* Fixed University Class Dialog */}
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
                    Fixed Commitment ·{" "}
                    {formatTimeRange(
                      selectedFixed.start_time,
                      selectedFixed.end_time
                    )}
                  </Badge>
                </div>
                <DialogTitle>{selectedFixed.title}</DialogTitle>
                <DialogDescription>
                  Locked university lecture/routine. Never overlapped by study
                  blocks.
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-2 pt-2">
                <Button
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
                  <span>Schedule Study Immediately After</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await onSkipFixedSlot(selectedFixed);
                    setSelectedFixed(null);
                  }}
                >
                  <span>Hide Slot for This Week</span>
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
};
