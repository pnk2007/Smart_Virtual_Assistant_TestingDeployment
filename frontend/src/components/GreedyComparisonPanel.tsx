import React from "react";
import { motion, AnimatePresence } from "framer-motion";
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
  CheckCircle2,
  FlaskConical,
  GitBranch,
  Layers,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { GreedyComparisonResponse } from "@/types";

interface GreedyComparisonPanelProps {
  open: boolean;
  onClose: () => void;
  data: GreedyComparisonResponse | null;
  loading: boolean;
  onSeedDemoWeek: () => void;
  seeding: boolean;
}

export const GreedyComparisonPanel: React.FC<GreedyComparisonPanelProps> = ({
  open,
  onClose,
  data,
  loading,
  onSeedDemoWeek,
  seeding,
}) => {
  return (
    <AnimatePresence>
      {open && (
        <motion.section
          initial={{ opacity: 0, height: 0, y: -8 }}
          animate={{ opacity: 1, height: "auto", y: 0 }}
          exit={{ opacity: 0, height: 0, y: -8 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className="overflow-hidden"
        >
          <div className="rounded-xl border bg-card p-4 shadow-sm">
            {/* Header Row */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="blue" className="font-mono uppercase">
                    <GitBranch className="h-3 w-3" />
                    Algorithm Benchmark Overlay
                  </Badge>
                  <h3 className="text-sm font-semibold text-foreground">
                    Naive Earliest-Fit Greedy vs. Anti-Greedy + DAG Pacing Solver
                  </h3>
                </div>
                <p className="text-xs text-muted-foreground">
                  Dashed orange ghost blocks on the timetable below show where a
                  naive greedy packer crams tasks into the earliest open hours
                  without multi-day spacing or recovery buffers.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="default"
                  size="sm"
                  disabled={seeding}
                  onClick={onSeedDemoWeek}
                  className="h-7 gap-1.5 text-xs"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>
                    {seeding
                      ? "Solving Exam Week..."
                      : "Load 4-Course Exam Week Demo"}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onClose}
                  aria-label="Close comparison panel"
                  className="h-7 w-7"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>

            {loading && !data ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                Running Naive Greedy vs. Anti-Greedy solver simulation...
              </div>
            ) : !data || !data.has_tasks ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-6 text-center">
                <p className="max-w-md text-xs text-muted-foreground">
                  No active study sessions are scheduled in this week yet. Click{" "}
                  <strong>Load 4-Course Exam Week Demo</strong> above (or ask
                  the AI Assistant to schedule multi-hour exam prep) to compare
                  both algorithms live on your timetable.
                </p>
              </div>
            ) : (
              <div className="mt-3.5 grid gap-4 lg:grid-cols-12">
                {/* Left 5 columns: Quantitative Metrics & Solver Rule Badges */}
                <div className="flex flex-col justify-between gap-3 lg:col-span-5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-lg border bg-muted/35 p-2.5">
                      <div className="text-[11px] text-muted-foreground">
                        Peak Daily Study Load
                      </div>
                      <div className="mt-1 flex items-baseline gap-1.5 font-mono">
                        <span className="text-xs text-orange-600 line-through dark:text-orange-400">
                          {data.metrics.peak_daily_greedy_hours}h
                        </span>
                        <span className="text-muted-foreground">&rarr;</span>
                        <span className="text-base font-bold text-primary">
                          {data.metrics.peak_daily_anti_greedy_hours}h
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        Hard daily cap: {data.algorithm_params.daily_hard_cap_hours}h
                      </div>
                    </div>

                    <div className="rounded-lg border bg-muted/35 p-2.5">
                      <div className="text-[11px] text-muted-foreground">
                        Daily Variance Reduction
                      </div>
                      <div className="mt-1 flex items-baseline gap-1.5 font-mono">
                        <span className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                          -{data.metrics.variance_reduction_pct}%
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          (&sigma; {data.metrics.std_dev_greedy} &rarr;{" "}
                          {data.metrics.std_dev_anti_greedy})
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        Spaced across {data.metrics.active_days_anti_greedy}d vs{" "}
                        {data.metrics.active_days_greedy}d
                      </div>
                    </div>

                    <div className="rounded-lg border bg-muted/35 p-2.5">
                      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <AlertTriangle className="h-3 w-3 text-orange-500" />
                        <span>Burnout Days (&gt;4.5h)</span>
                      </div>
                      <div className="mt-1 flex items-baseline gap-1.5 font-mono">
                        <span className="text-xs font-semibold text-orange-600 dark:text-orange-400">
                          {data.metrics.burnout_days_greedy}d Greedy
                        </span>
                        <span className="text-muted-foreground">vs</span>
                        <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                          {data.metrics.burnout_days_anti_greedy}d Ours
                        </span>
                      </div>
                    </div>

                    <div className="rounded-lg border bg-muted/35 p-2.5">
                      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <ShieldCheck className="h-3 w-3 text-primary" />
                        <span>Cognitive Break Buffers</span>
                      </div>
                      <div className="mt-1 font-mono text-sm font-bold text-foreground">
                        {data.metrics.recovery_breaks_minutes} mins
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        +{data.algorithm_params.break_buffer_minutes}m buffer
                        after every block
                      </div>
                    </div>
                  </div>

                  {/* Active Anti-Greedy Solver Parameters */}
                  <div className="rounded-lg border bg-muted/25 p-2.5 text-[11px]">
                    <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-foreground">
                      <Layers className="h-3.5 w-3.5 text-primary" />
                      <span>Active Solver Rules (src/capabilities/scheduler.py)</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                      <Badge variant="outline">
                        P(t) &lt; {data.algorithm_params.priority_threshold_x}
                      </Badge>
                      <Badge variant="outline">
                        Horizon &gt; {data.algorithm_params.days_horizon_y}d
                      </Badge>
                      <Badge variant="outline">Max 1–2 chunks/day</Badge>
                      <Badge variant="outline">Kahn&apos;s DAG + Max-Heap</Badge>
                      <Badge variant="emerald">
                        <CheckCircle2 className="h-2.5 w-2.5" />0 Fixed Overlaps
                      </Badge>
                    </div>
                  </div>
                </div>

                {/* Right 7 columns: Recharts Side-by-Side Daily Study Hours Comparison */}
                <div className="rounded-lg border bg-muted/20 p-3 lg:col-span-7">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">
                      Daily Study Load Distribution (Hours / Day)
                    </span>
                    <span className="flex items-center gap-3 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-orange-500 bg-orange-500/35" />
                        Naive Greedy
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm bg-[#2383E2]" />
                        Anti-Greedy Solver
                      </span>
                    </span>
                  </div>

                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={data.daily_comparison}
                        margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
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
                            border: "1px solid rgba(140,140,150,0.25)",
                            backgroundColor: "hsl(var(--popover))",
                            color: "hsl(var(--popover-foreground))",
                          }}
                        />
                        <ReferenceLine
                          y={data.algorithm_params.daily_hard_cap_hours}
                          stroke="#ef4444"
                          strokeDasharray="4 4"
                          label={{
                            value: "6.0h Daily Cap",
                            position: "insideTopRight",
                            fill: "#ef4444",
                            fontSize: 10,
                          }}
                        />
                        <Bar
                          dataKey="greedy_study_hours"
                          name="Naive Greedy (hrs)"
                          fill="#f97316"
                          fillOpacity={0.72}
                          radius={[4, 4, 0, 0]}
                        />
                        <Bar
                          dataKey="anti_greedy_study_hours"
                          name="Anti-Greedy Solver (hrs)"
                          fill="#2383E2"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            )}
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
};
