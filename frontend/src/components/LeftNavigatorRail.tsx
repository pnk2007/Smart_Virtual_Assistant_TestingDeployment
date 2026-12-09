import React, { useEffect, useMemo, useRef, useState } from "react";
import { Draggable } from "@fullcalendar/interaction";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  GripVertical,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  addDaysIso,
  classifyBlockCategory,
  cn,
  getMondayIso,
  pad2,
  toLocalDateIso,
} from "@/lib/utils";
import type { ScheduledBlockItem, TaskPoolItem } from "@/types";

export interface FeedVisibility {
  fixed: boolean;
  study: boolean;
  coding: boolean;
  personal: boolean;
}

interface LeftNavigatorRailProps {
  collapsed: boolean;
  language: "en" | "vi";
  weekStart: string;
  onSelectDate: (dateIso: string) => void;
  scheduledBlocks: ScheduledBlockItem[];
  taskPool: TaskPoolItem[];
  onAddPoolTask: (title: string, minutes: number) => void;
  onQuickSchedulePoolTask: (item: TaskPoolItem) => void;
  onRemovePoolTask: (id: string) => void;
  feedVisibility: FeedVisibility;
  onToggleFeed: (key: keyof FeedVisibility, checked: boolean) => void;
  showGreedyGhost: boolean;
  onToggleGreedyGhost: (checked: boolean) => void;
}

const MINI_MONTHS = [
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

export const LeftNavigatorRail: React.FC<LeftNavigatorRailProps> = ({
  collapsed,
  language,
  weekStart,
  onSelectDate,
  scheduledBlocks,
  taskPool,
  onAddPoolTask,
  onQuickSchedulePoolTask,
  onRemovePoolTask,
  feedVisibility,
  onToggleFeed,
  showGreedyGhost,
  onToggleGreedyGhost,
}) => {
  const [miniCursor, setMiniCursor] = useState(() => {
    const d = new Date(weekStart + "T00:00:00");
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  const [addingDraft, setAddingDraft] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftMins, setDraftMins] = useState(60);

  const poolRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const d = new Date(weekStart + "T00:00:00");
    setMiniCursor({ year: d.getFullYear(), month: d.getMonth() });
  }, [weekStart]);

  // Enable FullCalendar external drag from Backlog
  useEffect(() => {
    if (!poolRef.current) return;
    const draggable = new Draggable(poolRef.current, {
      itemSelector: ".fc-backlog-card",
      eventData: (el) => {
        const id = el.getAttribute("data-id") || "";
        const title = el.getAttribute("data-title") || "Study Task";
        const mins = Number(el.getAttribute("data-mins") || 60);
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return {
          title,
          duration: `${pad2(h)}:${pad2(m)}`,
          extendedProps: { poolId: id, durationMinutes: mins },
        };
      },
    });
    return () => draggable.destroy();
  }, [taskPool]);

  const todayIso = toLocalDateIso();
  const weekEndIso = addDaysIso(weekStart, 6);

  const datesWithTasks = useMemo(() => {
    const s = new Set<string>();
    for (const b of scheduledBlocks) {
      s.add(b.start_time.slice(0, 10));
    }
    return s;
  }, [scheduledBlocks]);

  // Build 42-day mini calendar cells (Monday-first)
  const miniCells = useMemo(() => {
    const first = new Date(miniCursor.year, miniCursor.month, 1);
    const monIso = getMondayIso(first);
    return Array.from({ length: 42 }, (_, idx) => {
      const iso = addDaysIso(monIso, idx);
      const dt = new Date(iso + "T00:00:00");
      return {
        iso,
        dayNum: dt.getDate(),
        inMonth: dt.getMonth() === miniCursor.month,
        isToday: iso === todayIso,
        inActiveWeek: iso >= weekStart && iso <= weekEndIso,
        hasTask: datesWithTasks.has(iso),
      };
    });
  }, [miniCursor, todayIso, weekStart, weekEndIso, datesWithTasks]);

  return (
    <motion.aside
      initial={false}
      animate={{
        width: collapsed ? 0 : 256,
        opacity: collapsed ? 0 : 1,
      }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      style={{ backgroundColor: "var(--rail-bg)" }}
      className={cn(
        "shrink-0 overflow-hidden border-r",
        collapsed && "pointer-events-none border-r-0"
      )}
      aria-label="Calendar Navigator and Task Backlog"
    >
      <div className="flex h-[calc(100vh-3rem)] w-64 flex-col gap-5 overflow-y-auto px-3.5 py-4">
        {/* 1. Notion-Calendar Style Mini Month Picker */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-semibold tracking-tight text-foreground">
              {MINI_MONTHS[miniCursor.month]} {miniCursor.year}
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  setMiniCursor((c) =>
                    c.month === 0
                      ? { year: c.year - 1, month: 11 }
                      : { year: c.year, month: c.month - 1 }
                  )
                }
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setMiniCursor((c) =>
                    c.month === 11
                      ? { year: c.year + 1, month: 0 }
                      : { year: c.year, month: c.month + 1 }
                  )
                }
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label="Next month"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 text-center text-[10px] font-medium text-muted-foreground">
            {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
              <span key={i} className="py-1">
                {d}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-y-0.5 text-center text-[11px]">
            {miniCells.map((c) => (
              <button
                key={c.iso}
                type="button"
                onClick={() => onSelectDate(c.iso)}
                className={cn(
                  "relative flex h-7 flex-col items-center justify-center rounded-md tabular-nums transition-colors",
                  !c.inMonth && "text-muted-foreground/45",
                  c.inMonth && "text-foreground/85 hover:bg-accent",
                  c.inActiveWeek && "bg-primary/10 font-medium",
                  c.isToday &&
                    "bg-primary font-semibold text-primary-foreground hover:bg-primary"
                )}
              >
                <span>{c.dayNum}</span>
                {c.hasTask && !c.isToday && (
                  <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-primary" />
                )}
              </button>
            ))}
          </div>
        </section>

        {/* 2. Unscheduled Backlog (Drag onto Calendar) */}
        <section className="flex flex-col gap-2 border-t pt-4">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {language === "vi" ? "Hàng đợi" : "Backlog"} ({taskPool.length})
            </span>
            <button
              type="button"
              onClick={() => setAddingDraft((v) => !v)}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
            >
              <Plus className="h-3 w-3" />
              <span>{language === "vi" ? "Thêm" : "New"}</span>
            </button>
          </div>

          {addingDraft && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!draftTitle.trim()) return;
                onAddPoolTask(draftTitle.trim(), draftMins);
                setDraftTitle("");
                setAddingDraft(false);
              }}
              className="space-y-1.5 rounded-lg border bg-card p-2 shadow-sm"
            >
              <input
                type="text"
                autoFocus
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Task title..."
                className="w-full rounded border bg-background px-2 py-1 text-xs outline-none focus:border-primary"
              />
              <div className="flex items-center justify-between gap-1.5">
                <select
                  value={draftMins}
                  onChange={(e) => setDraftMins(Number(e.target.value))}
                  className="rounded border bg-background px-2 py-1 font-mono text-[11px]"
                >
                  <option value={30}>30m</option>
                  <option value={45}>45m</option>
                  <option value={60}>1h</option>
                  <option value={90}>1.5h</option>
                  <option value={120}>2h</option>
                </select>
                <Button type="submit" size="xs">
                  Add Draft
                </Button>
              </div>
            </form>
          )}

          <div ref={poolRef} className="space-y-1.5">
            {taskPool.length === 0 ? (
              <p className="py-3 text-center text-[11px] text-muted-foreground">
                No unscheduled drafts.
              </p>
            ) : (
              taskPool.map((item) => {
                const cat = classifyBlockCategory(item.title, "scheduled");
                return (
                  <div
                    key={item.id}
                    data-id={item.id}
                    data-title={item.title}
                    data-mins={item.minutes}
                    title="Drag onto calendar or click check to auto-fit"
                    className="fc-backlog-card group flex cursor-grab items-center justify-between gap-1.5 rounded-lg border bg-card px-2 py-1.5 text-xs shadow-sm transition-all hover:border-primary/40 active:cursor-grabbing"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <GripVertical className="h-3 w-3 shrink-0 text-muted-foreground/50" />
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.dotColor }}
                      />
                      <span className="truncate font-medium text-foreground">
                        {item.title}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {item.minutes}m
                      </span>
                      <button
                        type="button"
                        onClick={() => onQuickSchedulePoolTask(item)}
                        title="Auto-fit into open slot today"
                        className="hidden rounded p-0.5 text-muted-foreground hover:text-primary group-hover:inline-flex"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemovePoolTask(item.id)}
                        title="Remove"
                        className="hidden rounded p-0.5 text-muted-foreground hover:text-destructive group-hover:inline-flex"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* 3. Calendar Layers & Naive Greedy Ghost Diff Layer */}
        <section className="mt-auto flex flex-col gap-2.5 border-t pt-4">
          <span className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {language === "vi" ? "Lớp hiển thị" : "Calendars & Layers"}
          </span>

          <div className="space-y-2 text-xs">
            {(
              [
                {
                  key: "study",
                  label:
                    language === "vi" ? "Ôn tập & Luyện thi" : "Study & Prep",
                  color: "#2383E2",
                },
                {
                  key: "coding",
                  label:
                    language === "vi" ? "Lab & Bài tập" : "Labs & Homework",
                  color: "#7c3aed",
                },
                {
                  key: "personal",
                  label: language === "vi" ? "Cá nhân" : "Personal",
                  color: "#10b981",
                },
                {
                  key: "fixed",
                  label:
                    language === "vi"
                      ? "Lịch học trường"
                      : "University Classes",
                  color: "#71717a",
                },
              ] as const
            ).map((layer) => (
              <label
                key={layer.key}
                className="flex cursor-pointer items-center justify-between rounded-md px-1 py-0.5 hover:bg-accent/50"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: layer.color }}
                  />
                  <span className="text-foreground/90">{layer.label}</span>
                </span>
                <Switch
                  checked={feedVisibility[layer.key]}
                  onCheckedChange={(v) => onToggleFeed(layer.key, v)}
                />
              </label>
            ))}

            {/* Algorithm Comparison Layer Toggle */}
            <label className="mt-1 flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-orange-500/40 bg-orange-500/5 px-2 py-1.5">
              <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-orange-700 dark:text-orange-300">
                <GitBranch className="h-3.5 w-3.5 shrink-0" />
                <span>Naive Greedy Ghost</span>
              </span>
              <Switch
                checked={showGreedyGhost}
                onCheckedChange={onToggleGreedyGhost}
              />
            </label>
          </div>
        </section>
      </div>
    </motion.aside>
  );
};
