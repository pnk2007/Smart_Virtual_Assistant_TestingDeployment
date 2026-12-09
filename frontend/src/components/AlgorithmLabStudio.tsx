import React, { useMemo } from "react";
import {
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
  Eye,
  FlaskConical,
  GitBranch,
  Layers,
  ShieldCheck,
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
  greedyData,
  loading,
  seeding,
  onSeedDemoWeek,
  onViewOverlayOnCalendar,
  onBackToSchedule,
}) => {
  const categoryDaily = useMemo(() => {
    const blocks = weekData?.blocks || [];
    const fixed = [
      ...(weekData?.fixed_slots || []),
      ...(weekData?.busy_slots || []),
    ];

    return DAYS.map((day, idx) => {
      const dateKey = addDaysIso(weekStart, idx);
      let study = 0;
      let coding = 0;
      let personal = 0;
      let classes = 0;

      for (const b of blocks) {
        if (b.start_time.slice(0, 10) !== dateKey) continue;
        if (completedIds.has(b.block_id)) continue;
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

      return {
        day,
        classes: Number(classes.toFixed(2)),
        study: Number(study.toFixed(2)),
        coding: Number(coding.toFixed(2)),
        personal: Number(personal.toFixed(2)),
      };
    });
  }, [weekData, weekStart, completedIds]);

  const priorityQueue = greedyData?.priority_queue || [];

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-5 sm:p-7">
      {/* Studio Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Badge variant="blue" className="font-mono uppercase">
              <GitBranch className="h-3 w-3" />
              Computational Thinking Engine
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">
              Week of {weekStart}
            </span>
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
            {language === "vi"
              ? "So sánh Thuật toán Anti-Greedy + DAG & Phân tích Tải nhận thức"
              : "Anti-Greedy + DAG Solver Benchmark & Workload Analytics"}
          </h2>
          <p className="max-w-2xl text-xs text-muted-foreground">
            Side-by-side mathematical comparison between Naive Earliest-Fit
            Greedy packing and our Multi-Stage Solver (Kahn&apos;s Topological
            Sort &rarr; Max-Heap Priority Scoring &rarr; Temporal Anti-Greedy
            Chunk Spacing).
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
          <Button variant="ghost" size="sm" onClick={onBackToSchedule}>
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Schedule</span>
          </Button>
        </div>
      </div>

      {loading && !greedyData ? (
        <div className="py-16 text-center text-xs text-muted-foreground">
          Simulating Naive Greedy baseline against Anti-Greedy solver...
        </div>
      ) : !greedyData || !greedyData.has_tasks ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <FlaskConical className="h-8 w-8 text-primary/70" />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">
                No Active Study Workload in This Week Yet
              </h3>
              <p className="max-w-md text-xs text-muted-foreground">
                Click <strong>Seed 4-Course Exam Week (14h)</strong> above (or
                schedule tasks via the AI Copilot) to run a live comparison
                between Naive Earliest-Fit Greedy cramming and Anti-Greedy
                multi-day pacing.
              </p>
            </div>
            <Button size="sm" disabled={seeding} onClick={onSeedDemoWeek}>
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Load 4-Course Exam Week Now</span>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* 1. Four Quantitative Proof Cards */}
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

          {/* 2. Dual Recharts Visualizations */}
          <div className="grid gap-4 lg:grid-cols-2">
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

            <Card>
              <CardHeader>
                <CardTitle>Total Weekly Cognitive Load Composition</CardTitle>
                <CardDescription>
                  Stacked daily hours across Fixed Lectures, Study Prep, Labs,
                  and Personal
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={categoryDaily}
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

          {/* 3. Live Max-Heap Priority Queue & DAG Dependency Inspector Table */}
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
    </main>
  );
};
