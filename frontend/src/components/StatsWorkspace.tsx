import React, { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowLeft,
  Edit3,
  GitBranch,
  Maximize2,
  Target,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { addDaysIso, classifyBlockCategory } from "@/lib/utils";
import type {
  GreedyComparisonResponse,
  WeekScheduleData,
} from "@/types";

interface StatsWorkspaceProps {
  language: "en" | "vi";
  weekStart: string;
  weekData: WeekScheduleData | null;
  completedIds: Set<string>;
  taskPoolCount: number;
  weeklyGoalHours: number;
  onChangeWeeklyGoalHours: (hrs: number) => void;
  greedyData: GreedyComparisonResponse | null;
  onSeedGreedyDemo: () => void;
  onBackToCalendar: () => void;
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const StatsWorkspace: React.FC<StatsWorkspaceProps> = ({
  language,
  weekStart,
  weekData,
  completedIds,
  taskPoolCount,
  weeklyGoalHours,
  onChangeWeeklyGoalHours,
  greedyData,
  onSeedGreedyDemo,
  onBackToCalendar,
}) => {
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(String(weeklyGoalHours));
  const [expandedMetric, setExpandedMetric] = useState<
    "scheduled" | "free" | "busiest" | null
  >(null);

  const stats = useMemo(() => {
    const blocks = weekData?.blocks || [];
    const fixed = [
      ...(weekData?.fixed_slots || []),
      ...(weekData?.busy_slots || []),
    ];

    let totalStudyMins = 0;
    let completedCount = 0;

    const daily = DAY_NAMES.map((day, idx) => {
      const dateKey = addDaysIso(weekStart, idx);
      let studyPrep = 0;
      let codingLabs = 0;
      let personal = 0;
      let fixedHrs = 0;

      for (const b of blocks) {
        if (b.start_time.slice(0, 10) !== dateKey) continue;
        if (completedIds.has(b.block_id)) {
          completedCount += 1;
          continue;
        }
        totalStudyMins += b.duration_minutes;
        const cat = classifyBlockCategory(
          b.title,
          "scheduled",
          "",
          b.entry_type || ""
        );
        const h = b.duration_minutes / 60;
        if (cat.key === "coding") codingLabs += h;
        else if (cat.key === "personal") personal += h;
        else studyPrep += h;
      }

      for (const f of fixed) {
        if (f.category === "sleep" || f.category === "meal") continue;
        if (f.start_time.slice(0, 10) !== dateKey) continue;
        const hrs = Math.max(
          0,
          (new Date(f.end_time).getTime() - new Date(f.start_time).getTime()) /
            3600000
        );
        fixedHrs += hrs;
      }

      const scheduled = Number((studyPrep + codingLabs + personal).toFixed(2));
      const free = Number(Math.max(0, 6.0 - scheduled).toFixed(2));
      const totalLoad = Number((scheduled + fixedHrs).toFixed(2));

      return {
        day,
        date: dateKey,
        scheduled,
        free,
        totalLoad,
        studyPrep: Number(studyPrep.toFixed(2)),
        codingLabs: Number(codingLabs.toFixed(2)),
        personal: Number(personal.toFixed(2)),
        fixedHrs: Number(fixedHrs.toFixed(2)),
      };
    });

    const scheduledHours = totalStudyMins / 60;
    const openFreeHours = Math.max(0, 42.0 - scheduledHours);
    let busiest = daily[0];
    for (const d of daily) {
      if (d.totalLoad > busiest.totalLoad) busiest = d;
    }

    return {
      daily,
      scheduledHours,
      openFreeHours,
      busiest,
      completedCount,
      totalBlocks: blocks.length,
    };
  }, [weekData, weekStart, completedIds]);

  const progressPct = Math.min(
    100,
    Math.round((stats.scheduledHours / Math.max(1, weeklyGoalHours)) * 100)
  );

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-5 sm:p-7">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            {language === "vi"
              ? "Thống kê khối lượng & Mục tiêu tuần"
              : "Workload Analytics & Algorithm Metrics"}
          </h2>
          <p className="text-xs text-muted-foreground">
            Interactive Recharts breakdown of Scheduled Study, Open Free Time,
            Busiest Day, and Anti-Greedy pacing performance.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onBackToCalendar}>
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>
            {language === "vi" ? "Quay lại Lịch biểu" : "Back to Calendar"}
          </span>
        </Button>
      </div>

      {/* 3 Unified Smooth Area-Line KPI Cards + Expand Buttons */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* Card 1: Scheduled Study */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <div>
              <CardDescription>Scheduled Study</CardDescription>
              <CardTitle className="mt-1 font-mono text-xl">
                {stats.scheduledHours.toFixed(1)} hrs
              </CardTitle>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant="blue" className="font-mono">
                {progressPct}% target
              </Badge>
              <Button
                variant="outline"
                size="icon"
                className="h-6 w-6"
                onClick={() => setExpandedMetric("scheduled")}
                aria-label="Expand Scheduled Study Details"
              >
                <Maximize2 className="h-3 w-3" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pb-3">
            <div className="h-20 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.daily}>
                  <defs>
                    <linearGradient id="gradStudy" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#2383E2" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#2383E2" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <RechartsTooltip
                    contentStyle={{
                      borderRadius: "8px",
                      fontSize: "11px",
                      backgroundColor: "hsl(var(--popover))",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="scheduled"
                    name="Scheduled (h)"
                    stroke="#2383E2"
                    strokeWidth={2}
                    fill="url(#gradStudy)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Open Free Time */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <div>
              <CardDescription>Open Free Time</CardDescription>
              <CardTitle className="mt-1 font-mono text-xl">
                {stats.openFreeHours.toFixed(1)} hrs
              </CardTitle>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant="emerald" className="font-mono">
                6.0h/d cap
              </Badge>
              <Button
                variant="outline"
                size="icon"
                className="h-6 w-6"
                onClick={() => setExpandedMetric("free")}
                aria-label="Expand Open Free Time Details"
              >
                <Maximize2 className="h-3 w-3" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pb-3">
            <div className="h-20 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.daily}>
                  <defs>
                    <linearGradient id="gradFree" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#10b981" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <RechartsTooltip
                    contentStyle={{
                      borderRadius: "8px",
                      fontSize: "11px",
                      backgroundColor: "hsl(var(--popover))",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="free"
                    name="Free Capacity (h)"
                    stroke="#10b981"
                    strokeWidth={2}
                    fill="url(#gradFree)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Card 3: Busiest Day (Unified Smooth Area-Line Curve) */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <div>
              <CardDescription>Busiest Day</CardDescription>
              <CardTitle className="mt-1 font-mono text-xl">
                {stats.busiest.totalLoad > 0
                  ? `${stats.busiest.day} (${stats.busiest.totalLoad.toFixed(1)}h)`
                  : "None yet"}
              </CardTitle>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant="amber" className="font-mono">
                Total load
              </Badge>
              <Button
                variant="outline"
                size="icon"
                className="h-6 w-6"
                onClick={() => setExpandedMetric("busiest")}
                aria-label="Expand Busiest Day Details"
              >
                <Maximize2 className="h-3 w-3" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pb-3">
            <div className="h-20 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.daily}>
                  <defs>
                    <linearGradient id="gradBusy" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <RechartsTooltip
                    contentStyle={{
                      borderRadius: "8px",
                      fontSize: "11px",
                      backgroundColor: "hsl(var(--popover))",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="totalLoad"
                    name="Total Load (h)"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    fill="url(#gradBusy)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Category Stacked Workload Chart + Weekly Goal Target Card */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-8">
          <CardHeader>
            <CardTitle>Daily Time Allocation by Category</CardTitle>
            <CardDescription>
              Stacked hours across University Classes, Study Prep, Coding Labs,
              and Personal Commitments
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={stats.daily}
                  margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="rgba(140,140,150,0.2)"
                  />
                  <XAxis
                    dataKey="day"
                    tick={{ fontSize: 11, fill: "#888" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "#888" }}
                    axisLine={false}
                    tickLine={false}
                    unit="h"
                  />
                  <RechartsTooltip
                    contentStyle={{
                      borderRadius: "8px",
                      fontSize: "12px",
                      backgroundColor: "hsl(var(--popover))",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Bar
                    dataKey="fixedHrs"
                    stackId="a"
                    name="Fixed Classes"
                    fill="#71717a"
                  />
                  <Bar
                    dataKey="studyPrep"
                    stackId="a"
                    name="Study & Exam Prep"
                    fill="#2383E2"
                  />
                  <Bar
                    dataKey="codingLabs"
                    stackId="a"
                    name="Coding & Homework"
                    fill="#8b5cf6"
                  />
                  <Bar
                    dataKey="personal"
                    stackId="a"
                    name="Personal"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="flex flex-col justify-between lg:col-span-4">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Target className="h-4 w-4 text-primary" />
                <CardTitle>Weekly Focus Goal</CardTitle>
              </div>
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setGoalDraft(String(weeklyGoalHours));
                  setEditingGoal((v) => !v);
                }}
              >
                <Edit3 className="h-3 w-3" />
                <span>Edit Target</span>
              </Button>
            </div>
            <CardDescription>
              Track scheduled & completed study blocks against your weekly target
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {editingGoal && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Math.max(
                    2,
                    Math.min(42, Number(goalDraft) || 15)
                  );
                  onChangeWeeklyGoalHours(parsed);
                  setEditingGoal(false);
                }}
                className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2"
              >
                <input
                  type="number"
                  step={0.5}
                  min={2}
                  max={42}
                  value={goalDraft}
                  onChange={(e) => setGoalDraft(e.target.value)}
                  className="w-20 rounded border bg-card px-2 py-1 font-mono text-xs"
                />
                <Button type="submit" size="xs">
                  Save
                </Button>
              </form>
            )}

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-muted-foreground">Focus Hours</span>
                <span className="font-mono font-semibold">
                  {stats.scheduledHours.toFixed(1)}h /{" "}
                  {weeklyGoalHours.toFixed(1)}h ({progressPct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <div className="space-y-2 border-t pt-3 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Completed Sessions</span>
                <strong className="font-mono">
                  {stats.completedCount} / {stats.totalBlocks}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Unscheduled Inbox</span>
                <strong className="font-mono">{taskPoolCount} drafts</strong>
              </div>
              {greedyData && greedyData.has_tasks && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Anti-Greedy Variance Reduction
                  </span>
                  <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                    -{greedyData.metrics.variance_reduction_pct}%
                  </strong>
                </div>
              )}
            </div>

            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={onSeedGreedyDemo}
            >
              <GitBranch className="h-3.5 w-3.5 text-primary" />
              <span>Seed 4-Course Anti-Greedy Benchmark</span>
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* KPI Expand Detail Modal */}
      <Dialog
        open={Boolean(expandedMetric)}
        onOpenChange={(open) => {
          if (!open) setExpandedMetric(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {expandedMetric === "scheduled"
                ? "Scheduled Study — Day-by-Day Breakdown"
                : expandedMetric === "free"
                ? "Open Free Time — Day-by-Day Capacity"
                : "Busiest Day — Total Cognitive Load"}
            </DialogTitle>
            <DialogDescription>
              Week starting {weekStart} (6.0h hard daily study cap)
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 pt-2 text-xs">
            {stats.daily.map((d) => {
              const val =
                expandedMetric === "scheduled"
                  ? d.scheduled
                  : expandedMetric === "free"
                  ? d.free
                  : d.totalLoad;
              const maxRef = expandedMetric === "busiest" ? 10 : 6;
              const pct = Math.min(100, Math.round((val / maxRef) * 100));
              return (
                <div
                  key={d.date}
                  className="grid grid-cols-12 items-center gap-2"
                >
                  <span className="col-span-3 font-mono text-muted-foreground">
                    {d.day} {d.date.slice(5)}
                  </span>
                  <div className="col-span-7 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="col-span-2 text-right font-mono font-semibold">
                    {val.toFixed(1)}h
                  </span>
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
};
