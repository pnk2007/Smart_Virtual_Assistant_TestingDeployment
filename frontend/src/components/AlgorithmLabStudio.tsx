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
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Edit3,
  Eye,
  FlaskConical,
  GitBranch,
  Layers,
  Maximize2,
  ShieldCheck,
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

interface AlgorithmLabStudioProps {
  language: "en" | "vi";
  weekStart: string;
  weekData: WeekScheduleData | null;
  completedIds: Set<string>;
  taskPoolCount: number;
  weeklyGoalHours: number;
  onChangeWeeklyGoalHours: (hrs: number) => void;
  greedyData: GreedyComparisonResponse | null;
  loading: boolean;
  seeding: boolean;
  onSeedDemoWeek: () => void;
  onViewOverlayOnCalendar: () => void;
  onBackToSchedule: () => void;
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const AlgorithmLabStudio: React.FC<AlgorithmLabStudioProps> = ({
  language,
  weekStart,
  weekData,
  completedIds,
  taskPoolCount,
  weeklyGoalHours,
  onChangeWeeklyGoalHours,
  greedyData,
  loading,
  seeding,
  onSeedDemoWeek,
  onViewOverlayOnCalendar,
  onBackToSchedule,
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

    const daily = DAYS.map((day, idx) => {
      const dateKey = addDaysIso(weekStart, idx);
      let study = 0;
      let coding = 0;
      let personal = 0;
      let classes = 0;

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
        const hrs = b.duration_minutes / 60;
        if (cat.key === "coding") coding += hrs;
        else if (cat.key === "personal") personal += hrs;
        else study += hrs;
      }

      for (const f of fixed) {
        if (f.category === "sleep" || f.category === "meal") continue;
        if (f.start_time.slice(0, 10) !== dateKey) continue;
        const hrs = Math.max(
          0,
          (new Date(f.end_time).getTime() - new Date(f.start_time).getTime()) /
            3600000
        );
        classes += hrs;
      }

      const scheduled = Number((study + coding + personal).toFixed(2));
      const free = Number(Math.max(0, 6.0 - scheduled).toFixed(2));
      const totalLoad = Number((scheduled + classes).toFixed(2));

      return {
        day,
        date: dateKey,
        scheduled,
        free,
        totalLoad,
        classes: Number(classes.toFixed(2)),
        study: Number(study.toFixed(2)),
        coding: Number(coding.toFixed(2)),
        personal: Number(personal.toFixed(2)),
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

  const priorityQueue = greedyData?.priority_queue || [];

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-5 sm:p-7">
      {/* Studio Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Badge variant="blue" className="font-mono uppercase">
              <GitBranch className="h-3 w-3" />
              Workload Stats &amp; Anti-Greedy Engine
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">
              Week of {weekStart}
            </span>
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
            {language === "vi"
              ? "Thống kê Học tập, Mục tiêu Tuần & So sánh Thuật toán Anti-Greedy"
              : "Academic Workload Statistics, Weekly Goals & Anti-Greedy Benchmark"}
          </h2>
          <p className="max-w-2xl text-xs text-muted-foreground">
            Live breakdown of Scheduled Study, Open Free Time, Busiest Day,
            Weekly Target Progress, and mathematical comparison against Naive
            Earliest-Fit Greedy packing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="default"
            size="sm"
            disabled={seeding}
            onClick={onSeedDemoWeek}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>
              {seeding
                ? "Running Solver..."
                : "Seed 4-Course Exam Week (14h)"}
            </span>
          </Button>
          {greedyData?.has_tasks && (
            <Button
              variant="outline"
              size="sm"
              onClick={onViewOverlayOnCalendar}
            >
              <Eye className="h-3.5 w-3.5 text-orange-500" />
              <span>View Ghost Diff on Calendar</span>
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={onBackToSchedule}>
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>
              {language === "vi" ? "Quay lại Lịch biểu" : "Back to Calendar"}
            </span>
          </Button>
        </div>
      </div>

      {/* SECTION A: 3 Unified Smooth Area-Line KPI Cards + Expand (⤢) Buttons */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* KPI 1: Scheduled Study (Sapphire Blue) */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <div>
              <CardDescription>
                {language === "vi" ? "Giờ tự học đã xếp" : "Scheduled Study"}
              </CardDescription>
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
                title="Expand Detailed Breakdown (⤢)"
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
                      <stop
                        offset="100%"
                        stopColor="#2383E2"
                        stopOpacity={0.02}
                      />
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

        {/* KPI 2: Open Free Time (Emerald Green) */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <div>
              <CardDescription>
                {language === "vi" ? "Giờ trống khả dụng" : "Open Free Time"}
              </CardDescription>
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
                title="Expand Detailed Breakdown (⤢)"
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
                      <stop
                        offset="100%"
                        stopColor="#10b981"
                        stopOpacity={0.02}
                      />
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

        {/* KPI 3: Busiest Day (Unified Smooth Amber-Orange Area-Line Curve!) */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <div>
              <CardDescription>
                {language === "vi" ? "Ngày tải cao nhất" : "Busiest Day"}
              </CardDescription>
              <CardTitle className="mt-1 font-mono text-xl">
                {stats.busiest.totalLoad > 0
                  ? `${stats.busiest.day} (${stats.busiest.totalLoad.toFixed(
                      1
                    )}h)`
                  : "None yet"}
              </CardTitle>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant="amber" className="font-mono">
                Peak Load
              </Badge>
              <Button
                variant="outline"
                size="icon"
                className="h-6 w-6"
                onClick={() => setExpandedMetric("busiest")}
                aria-label="Expand Busiest Day Details"
                title="Expand Detailed Breakdown (⤢)"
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
                    <linearGradient
                      id="gradBusiest"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.35} />
                      <stop
                        offset="100%"
                        stopColor="#f59e0b"
                        stopOpacity={0.02}
                      />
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
                    fill="url(#gradBusiest)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* SECTION B: Weekly Goals & Target Progress + Total Cognitive Load Composition */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Weekly Goal Target Card with Edit Target */}
        <Card className="lg:col-span-1">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <div>
              <CardTitle className="flex items-center gap-1.5">
                <Target className="h-4 w-4 text-primary" />
                <span>
                  {language === "vi"
                    ? "Mục tiêu & Tiến độ Tuần"
                    : "Weekly Goals & Progress"}
                </span>
              </CardTitle>
              <CardDescription>
                Personal weekly deep-work target
              </CardDescription>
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
                <span className="text-xs text-muted-foreground">hrs/wk</span>
                <Button type="submit" size="xs" className="ml-auto">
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
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <div className="space-y-2 border-t pt-3 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Completed Sessions
                </span>
                <strong className="font-mono">
                  {stats.completedCount} / {stats.totalBlocks}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Task Pool / Unscheduled
                </span>
                <strong className="font-mono">{taskPoolCount} drafts</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Peak Day Load</span>
                <strong className="font-mono">
                  {stats.busiest.day} · {stats.busiest.totalLoad.toFixed(1)}h
                </strong>
              </div>
              {greedyData && greedyData.has_tasks && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Anti-Greedy Variance Drop
                  </span>
                  <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                    -{greedyData.metrics.variance_reduction_pct}%
                  </strong>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Stacked Cognitive Load Composition Chart */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Total Weekly Cognitive Load Composition</CardTitle>
            <CardDescription>
              Stacked daily hours across Fixed Lectures, Study Prep, Labs, and
              Personal Commitments
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={stats.daily}
                  margin={{ top: 10, right: 12, left: -18, bottom: 0 }}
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
                    dataKey="classes"
                    stackId="a"
                    name="University Classes"
                    fill="#71717a"
                  />
                  <Bar
                    dataKey="study"
                    stackId="a"
                    name="Study & Exam Prep"
                    fill="#2383E2"
                  />
                  <Bar
                    dataKey="coding"
                    stackId="a"
                    name="Labs & Homework"
                    fill="#7c3aed"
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
      </div>

      {/* SECTION C: Anti-Greedy vs. Naive Greedy Algorithm Benchmark */}
      {loading && !greedyData ? (
        <div className="py-10 text-center text-xs text-muted-foreground">
          Simulating Naive Greedy baseline against Anti-Greedy solver...
        </div>
      ) : !greedyData || !greedyData.has_tasks ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <FlaskConical className="h-7 w-7 text-primary/70" />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">
                Compare Naive Greedy Cramming vs. Anti-Greedy Pacing
              </h3>
              <p className="max-w-md text-xs text-muted-foreground">
                Click <strong>Seed 4-Course Exam Week (14h)</strong> to run a
                live benchmark comparing Naive Earliest-Fit Greedy packing
                against our Multi-Stage Anti-Greedy + DAG solver.
              </p>
            </div>
            <Button size="sm" disabled={seeding} onClick={onSeedDemoWeek}>
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Seed 4-Course Exam Week (14h)</span>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Peak Daily Study Load</CardDescription>
                <div className="flex items-baseline gap-2 pt-1 font-mono">
                  <span className="text-sm text-orange-500 line-through">
                    {greedyData.metrics.peak_daily_greedy_hours}h
                  </span>
                  <span className="text-muted-foreground">&rarr;</span>
                  <span className="text-2xl font-bold text-primary">
                    {greedyData.metrics.peak_daily_anti_greedy_hours}h
                  </span>
                </div>
              </CardHeader>
              <CardContent className="text-[11px] text-muted-foreground">
                Respects {greedyData.algorithm_params.daily_hard_cap_hours}h
                hard daily study limit
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Daily Variance Reduction</CardDescription>
                <div className="flex items-baseline gap-2 pt-1 font-mono">
                  <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                    -{greedyData.metrics.variance_reduction_pct}%
                  </span>
                  <span className="text-xs text-muted-foreground">
                    (&sigma; {greedyData.metrics.std_dev_greedy} &rarr;{" "}
                    {greedyData.metrics.std_dev_anti_greedy})
                  </span>
                </div>
              </CardHeader>
              <CardContent className="text-[11px] text-muted-foreground">
                Distributed across {greedyData.metrics.active_days_anti_greedy}{" "}
                days vs {greedyData.metrics.active_days_greedy} crammed days
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5 text-orange-500" />
                  <span>Burnout Days (&gt;4.5h Study)</span>
                </CardDescription>
                <div className="flex items-baseline gap-2 pt-1 font-mono">
                  <span className="text-sm font-semibold text-orange-500">
                    {greedyData.metrics.burnout_days_greedy}d Greedy
                  </span>
                  <span className="text-muted-foreground">vs</span>
                  <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                    {greedyData.metrics.burnout_days_anti_greedy}d
                  </span>
                </div>
              </CardHeader>
              <CardContent className="text-[11px] text-muted-foreground">
                Eliminates back-to-back marathon cramming
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                  <span>Cognitive Recovery Buffers</span>
                </CardDescription>
                <div className="pt-1 font-mono text-2xl font-bold text-foreground">
                  {greedyData.metrics.recovery_breaks_minutes}m
                </div>
              </CardHeader>
              <CardContent className="text-[11px] text-muted-foreground">
                +{greedyData.algorithm_params.break_buffer_minutes}m mandatory
                break after each session
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>
                Naive Earliest-Fit Greedy vs. Anti-Greedy Pacing
              </CardTitle>
              <CardDescription>
                Study hours per day compared against the 6.0h daily hard cap
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={greedyData.daily_comparison}
                    margin={{ top: 10, right: 12, left: -18, bottom: 0 }}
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
                    <ReferenceLine
                      y={greedyData.algorithm_params.daily_hard_cap_hours}
                      stroke="#ef4444"
                      strokeDasharray="4 4"
                      label={{
                        value: "6.0h Cap",
                        position: "insideTopRight",
                        fill: "#ef4444",
                        fontSize: 10,
                      }}
                    />
                    <Bar
                      dataKey="greedy_study_hours"
                      name="Naive Greedy (h)"
                      fill="#f97316"
                      fillOpacity={0.78}
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="anti_greedy_study_hours"
                      name="Anti-Greedy Solver (h)"
                      fill="#2383E2"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {priorityQueue.length > 0 && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-primary" />
                      <span>
                        Max-Heap Priority Queue &amp; Kahn&apos;s DAG Execution
                        Order
                      </span>
                    </CardTitle>
                    <CardDescription>
                      Official ADR-003 scoring formula: P(t) = 0.35&middot;I(t)
                      + 0.15&middot;E(t) + 0.50&middot;U(t)
                    </CardDescription>
                  </div>
                  <Badge variant="emerald" className="font-mono">
                    <CheckCircle2 className="h-3 w-3" />0 Fixed-Slot Conflicts
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b text-[11px] font-medium text-muted-foreground">
                        <th className="py-2 pr-3">Heap Rank</th>
                        <th className="py-2 pr-3">Task</th>
                        <th className="py-2 pr-3">Workload</th>
                        <th className="py-2 pr-3">DAG Prereqs</th>
                        <th className="py-2 pr-3 font-mono">
                          I(t) / E(t) / U(t)
                        </th>
                        <th className="py-2 pr-3 font-mono">Score P(t)</th>
                        <th className="py-2">Placement Strategy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {priorityQueue.map((item, idx) => (
                        <tr key={item.task_id} className="hover:bg-muted/30">
                          <td className="py-2.5 pr-3 font-mono text-muted-foreground">
                            #{idx + 1}
                          </td>
                          <td className="py-2.5 pr-3 font-medium text-foreground">
                            {item.title}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-muted-foreground">
                            {item.estimated_minutes}m ({item.sessions_count}{" "}
                            {item.sessions_count === 1 ? "block" : "blocks"})
                          </td>
                          <td className="py-2.5 pr-3 font-mono">
                            {item.dependencies.length > 0 ? (
                              <Badge variant="violet" className="font-mono">
                                After {item.dependencies.join(", ")}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-muted-foreground">
                            {item.importance_term} / {item.effort_term} /{" "}
                            {item.urgency_term}
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-bold text-primary">
                            {item.priority_score.toFixed(1)}
                          </td>
                          <td className="py-2.5">
                            {item.anti_greedy_paced ? (
                              <Badge variant="blue">
                                Anti-Greedy Multi-Day Spaced
                              </Badge>
                            ) : (
                              <Badge variant="outline">
                                Direct Working Window
                              </Badge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* KPI Expand (⤢) Detailed Breakdown Modal */}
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
              Week starting {weekStart} · 6.0h daily deep-study cap
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2.5 pt-2 text-xs">
            {stats.daily.map((d) => {
              const val =
                expandedMetric === "scheduled"
                  ? d.scheduled
                  : expandedMetric === "free"
                  ? d.free
                  : d.totalLoad;
              const maxRef = expandedMetric === "busiest" ? 10 : 6;
              const pct = Math.min(100, Math.round((val / maxRef) * 100));
              const barColor =
                expandedMetric === "free"
                  ? "bg-emerald-500"
                  : expandedMetric === "busiest"
                  ? "bg-amber-500"
                  : "bg-[#2383E2]";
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
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="col-span-2 text-right font-mono font-semibold">
                    {val.toFixed(1)}h
                  </span>
                </div>
              );
            })}

            <div className="mt-3 rounded-lg border bg-muted/40 p-2.5 text-[11px] text-muted-foreground">
              {expandedMetric === "scheduled" &&
                `You have ${stats.scheduledHours.toFixed(
                  1
                )}h scheduled (${progressPct}% of your ${weeklyGoalHours.toFixed(
                  1
                )}h weekly target).`}
              {expandedMetric === "free" &&
                `${stats.openFreeHours.toFixed(
                  1
                )}h of deep-work capacity remains open across the week before hitting the 6.0h/day burnout cap.`}
              {expandedMetric === "busiest" &&
                `Peak combined workload is on ${
                  stats.busiest.day
                } (${stats.busiest.totalLoad.toFixed(
                  1
                )}h including university lectures & scheduled tasks).`}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
};
