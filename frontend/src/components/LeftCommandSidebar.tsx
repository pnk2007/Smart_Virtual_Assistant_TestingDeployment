import React, { useEffect, useRef, useState } from "react";
import { Draggable } from "@fullcalendar/interaction";
import { motion } from "framer-motion";
import {
  ArrowUp,
  CheckCircle2,
  GripVertical,
  Inbox,
  Layers,
  Loader2,
  PanelLeftClose,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { classifyBlockCategory, cn } from "@/lib/utils";
import type { ChatMessage, TaskPoolItem } from "@/types";

export interface FeedVisibility {
  fixed: boolean;
  study: boolean;
  coding: boolean;
  personal: boolean;
}

interface LeftCommandSidebarProps {
  collapsed: boolean;
  onCollapse: () => void;
  language: "en" | "vi";
  chatMessages: ChatMessage[];
  isThinking: boolean;
  onSendPrompt: (text: string) => void;
  onClearChat: () => void;
  calloutResponse: any | null;
  onDismissCallout: () => void;
  onReplyClarification: (reply: string) => void;
  onApproveProposal: () => void;
  onRejectProposal: () => void;
  onResolveOverload: (action: string) => void;
  onSubmitManualTask: (payload: {
    title: string;
    estimated_minutes: number;
    importance: number;
    deadline: string;
  }) => void;
  taskPool: TaskPoolItem[];
  onAddPoolTask: (title: string, minutes: number) => void;
  onQuickSchedulePoolTask: (item: TaskPoolItem) => void;
  onRemovePoolTask: (id: string) => void;
  feedVisibility: FeedVisibility;
  onToggleFeed: (key: keyof FeedVisibility, checked: boolean) => void;
}

const DEMO_PROMPTS_EN = [
  {
    label: "Spaced Exam Prep",
    text: "Study Calculus midterm 4 hours before Saturday at 20:00",
  },
  {
    label: "Daily Gym 1h",
    text: "go gym about 1 hour daily",
  },
  {
    label: "Free Slots",
    text: "What free study slots do I have this week?",
  },
];

const DEMO_PROMPTS_VI = [
  {
    label: "Ôn thi rải đều",
    text: "Ôn tập Giải tích 4 tiếng trước 20h thứ Bảy",
  },
  {
    label: "Tập gym mỗi ngày",
    text: "tập gym khoảng 1 tiếng mỗi ngày",
  },
  {
    label: "Kiểm tra giờ trống",
    text: "Tuần này mình còn trống buổi tối nào không?",
  },
];

export const LeftCommandSidebar: React.FC<LeftCommandSidebarProps> = ({
  collapsed,
  onCollapse,
  language,
  chatMessages,
  isThinking,
  onSendPrompt,
  onClearChat,
  calloutResponse,
  onDismissCallout,
  onReplyClarification,
  onApproveProposal,
  onRejectProposal,
  onResolveOverload,
  onSubmitManualTask,
  taskPool,
  onAddPoolTask,
  onQuickSchedulePoolTask,
  onRemovePoolTask,
  feedVisibility,
  onToggleFeed,
}) => {
  const [promptText, setPromptText] = useState("");
  const [clarifyText, setClarifyText] = useState("");
  const [showPoolForm, setShowPoolForm] = useState(false);
  const [poolTitle, setPoolTitle] = useState("");
  const [poolMins, setPoolMins] = useState(45);

  const [manualTitle, setManualTitle] = useState("");
  const [manualMins, setManualMins] = useState(60);
  const [manualImp, setManualImp] = useState(3);
  const [manualDeadline, setManualDeadline] = useState("");

  const chatFeedRef = useRef<HTMLDivElement>(null);
  const poolListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
    }
  }, [chatMessages, isThinking]);

  // Wire FullCalendar external Draggable on Task Pool items
  useEffect(() => {
    if (!poolListRef.current) return;
    const draggable = new Draggable(poolListRef.current, {
      itemSelector: ".fc-external-pool-item",
      eventData: (eventEl) => {
        const id = eventEl.getAttribute("data-pool-id") || "";
        const title = eventEl.getAttribute("data-pool-title") || "Study Task";
        const mins = Number(eventEl.getAttribute("data-pool-mins") || 45);
        const hours = Math.floor(mins / 60);
        const rem = mins % 60;
        const duration = `${String(hours).padStart(2, "0")}:${String(
          rem
        ).padStart(2, "0")}`;
        return {
          title,
          duration,
          extendedProps: {
            poolId: id,
            durationMinutes: mins,
          },
        };
      },
    });
    return () => draggable.destroy();
  }, [taskPool]);

  const handlePromptSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = promptText.trim();
    if (!trimmed || isThinking) return;
    setPromptText("");
    onSendPrompt(trimmed);
  };

  const quickPrompts = language === "vi" ? DEMO_PROMPTS_VI : DEMO_PROMPTS_EN;

  return (
    <motion.aside
      initial={false}
      animate={{
        width: collapsed ? 0 : 348,
        opacity: collapsed ? 0 : 1,
      }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      style={{ backgroundColor: "var(--sidebar-surface)" }}
      className={cn(
        "shrink-0 overflow-hidden border-r",
        collapsed && "pointer-events-none border-r-0"
      )}
      aria-label="AI Assistant and Task Command Panel"
    >
      <div className="flex h-[calc(100vh-3rem)] w-[348px] flex-col gap-3.5 overflow-y-auto p-3.5">
        {/* Compact Workspace Header */}
        <div className="flex items-center justify-between border-b pb-2">
          <span className="truncate text-[11px] font-medium text-muted-foreground">
            {language === "vi"
              ? "Bảng điều khiển lập lịch"
              : "Planner Command Panel"}
          </span>
          <Button
            variant="ghost"
            size="icon"
            onClick={onCollapse}
            title="Collapse Sidebar (Ctrl+\)"
            aria-label="Collapse Sidebar"
            className="h-6 w-6 text-muted-foreground"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* 1. AI SCHEDULING ASSISTANT */}
        <section className="flex flex-col gap-2.5 rounded-xl border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-primary" />
              <h2 className="text-xs font-semibold text-foreground">
                {language === "vi"
                  ? "Trợ lý lập lịch AI"
                  : "AI Scheduling Assistant"}
              </h2>
              <Badge
                variant={isThinking ? "violet" : "blue"}
                className="px-1.5 py-0 font-mono text-[10px]"
              >
                {isThinking
                  ? language === "vi"
                    ? "Đang xếp..."
                    : "Thinking..."
                  : "Ready"}
              </Badge>
            </div>
            <button
              type="button"
              onClick={onClearChat}
              className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {language === "vi" ? "Xóa" : "Clear"}
            </button>
          </div>

          {/* Message History Stream */}
          <div
            ref={chatFeedRef}
            role="log"
            aria-live="polite"
            className="flex max-h-48 min-h-[112px] flex-col gap-2 overflow-y-auto rounded-lg border bg-muted/35 p-2.5"
          >
            {chatMessages.slice(-12).map((msg) =>
              msg.role === "user" ? (
                <div
                  key={msg.id}
                  className="max-w-[88%] self-end rounded-xl rounded-br-sm bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground shadow-sm"
                >
                  {msg.text}
                </div>
              ) : (
                <div
                  key={msg.id}
                  className={cn(
                    "flex flex-col gap-1 border-l-2 pl-2.5 text-xs leading-relaxed text-foreground",
                    msg.tone === "warn"
                      ? "border-amber-500"
                      : msg.tone === "error"
                      ? "border-rose-500"
                      : msg.tone === "commitment"
                      ? "border-emerald-500"
                      : "border-primary"
                  )}
                >
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {msg.badge || "ASSISTANT"}
                  </span>
                  <span>{msg.text}</span>
                </div>
              )
            )}

            {isThinking && (
              <div className="flex items-center gap-2 rounded-md bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                <span>
                  {language === "vi"
                    ? "Đang phân tích ràng buộc lịch học..."
                    : "Solving DAG & Anti-Greedy constraints..."}
                </span>
              </div>
            )}
          </div>

          {/* Contextual Action Callout (Clarification, Decomposition Approval, Overload, Manual Fallback) */}
          {calloutResponse && (
            <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs">
              <div className="flex items-center justify-between">
                <Badge
                  variant={
                    calloutResponse.status === "REJECTED"
                      ? "rose"
                      : calloutResponse.status === "OVERLOAD" ||
                        calloutResponse.status === "CLARIFICATION_NEEDED"
                      ? "amber"
                      : "blue"
                  }
                >
                  {calloutResponse.status}
                </Badge>
                <button
                  type="button"
                  onClick={onDismissCallout}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <p className="text-xs leading-snug text-foreground">
                {calloutResponse.message}
              </p>

              {calloutResponse.status === "CLARIFICATION_NEEDED" && (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={clarifyText}
                    onChange={(e) => setClarifyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && clarifyText.trim()) {
                        onReplyClarification(clarifyText.trim());
                        setClarifyText("");
                      }
                    }}
                    placeholder="e.g., Friday at 18:00, 90m"
                    className="flex-1 rounded-md border bg-card px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-ring"
                  />
                  <Button
                    size="xs"
                    onClick={() => {
                      if (clarifyText.trim()) {
                        onReplyClarification(clarifyText.trim());
                        setClarifyText("");
                      }
                    }}
                  >
                    Reply
                  </Button>
                </div>
              )}

              {calloutResponse.status === "PENDING_APPROVAL" && (
                <div className="flex gap-1.5">
                  <Button size="xs" onClick={onApproveProposal}>
                    Save Study Sessions
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={onRejectProposal}
                  >
                    Cancel
                  </Button>
                </div>
              )}

              {calloutResponse.status === "OVERLOAD" && (
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="xs"
                    onClick={() => onResolveOverload("partial_fit")}
                  >
                    Fit Available Hours
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => onResolveOverload("defer_lowest")}
                  >
                    Defer Lowest
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => onResolveOverload("extend_horizon")}
                  >
                    Extend (+3d)
                  </Button>
                </div>
              )}

              {calloutResponse.status === "FALLBACK" && (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="Task title"
                    className="w-full rounded border bg-card px-2 py-1 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min={15}
                      max={720}
                      value={manualMins}
                      onChange={(e) => setManualMins(Number(e.target.value))}
                      className="rounded border bg-card px-2 py-1 text-xs"
                    />
                    <select
                      value={manualImp}
                      onChange={(e) => setManualImp(Number(e.target.value))}
                      className="rounded border bg-card px-2 py-1 text-xs"
                    >
                      <option value={2}>Low</option>
                      <option value={3}>Medium</option>
                      <option value={4}>High</option>
                      <option value={5}>Urgent</option>
                    </select>
                  </div>
                  <input
                    type="datetime-local"
                    value={manualDeadline}
                    onChange={(e) => setManualDeadline(e.target.value)}
                    className="w-full rounded border bg-card px-2 py-1 text-xs"
                  />
                  <Button
                    size="xs"
                    className="w-full"
                    onClick={() => {
                      if (!manualTitle.trim()) return;
                      onSubmitManualTask({
                        title: manualTitle.trim(),
                        estimated_minutes: manualMins,
                        importance: manualImp,
                        deadline: manualDeadline,
                      });
                      setManualTitle("");
                    }}
                  >
                    Add to Schedule
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* 1-Click Quick Scenario Chips */}
          <div className="flex flex-wrap gap-1">
            {quickPrompts.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => setPromptText(chip.text)}
                className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-foreground"
              >
                <Sparkles className="h-2.5 w-2.5 text-primary" />
                <span>{chip.label}</span>
              </button>
            ))}
          </div>

          {/* Prompt Capsule Input */}
          <form
            onSubmit={handlePromptSubmit}
            className="rounded-xl border bg-background p-2 transition-shadow focus-within:border-primary focus-within:ring-1 focus-within:ring-primary/30"
          >
            <textarea
              rows={2}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handlePromptSubmit();
                }
              }}
              placeholder={
                language === "vi"
                  ? "Nhập lịch học hoặc thói quen... (Enter để gửi)"
                  : "Describe study tasks or habits... (Enter to schedule)"
              }
              className="w-full resize-none bg-transparent text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <div className="mt-1 flex items-center justify-between">
              <span className="font-mono text-[10px] text-muted-foreground">
                Enter &crarr; · Shift+Enter
              </span>
              <Button
                type="submit"
                size="icon"
                disabled={!promptText.trim() || isThinking}
                aria-label="Send schedule request"
                className="h-6 w-6 rounded-full"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
            </div>
          </form>
        </section>

        {/* 2. TASK POOL / INBOX (DRAGGABLE TO FULLCALENDAR) */}
        <section className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Inbox className="h-3.5 w-3.5 text-violet-500" />
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Task Pool / Inbox ({taskPool.length})
              </h3>
            </div>
            <Button
              variant="outline"
              size="xs"
              onClick={() => setShowPoolForm((v) => !v)}
              className="h-6 px-2 text-[11px]"
            >
              <Plus className="h-3 w-3" />
              <span>{language === "vi" ? "Thêm" : "Add"}</span>
            </Button>
          </div>

          {showPoolForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!poolTitle.trim()) return;
                onAddPoolTask(poolTitle.trim(), poolMins);
                setPoolTitle("");
                setShowPoolForm(false);
              }}
              className="flex items-center gap-1.5 rounded-lg border bg-muted/40 p-1.5"
            >
              <input
                type="text"
                value={poolTitle}
                onChange={(e) => setPoolTitle(e.target.value)}
                placeholder="Draft task..."
                className="min-w-0 flex-1 rounded border bg-card px-2 py-1 text-xs outline-none"
                autoFocus
              />
              <input
                type="number"
                min={15}
                max={240}
                step={15}
                value={poolMins}
                onChange={(e) => setPoolMins(Number(e.target.value))}
                className="w-14 rounded border bg-card px-1.5 py-1 text-center font-mono text-xs"
              />
              <Button type="submit" size="xs">
                Save
              </Button>
            </form>
          )}

          <div ref={poolListRef} className="space-y-1.5">
            {taskPool.length === 0 ? (
              <p className="py-2 text-center text-[11px] text-muted-foreground">
                Inbox empty — all drafts scheduled!
              </p>
            ) : (
              taskPool.map((item) => {
                const cat = classifyBlockCategory(item.title, "scheduled");
                return (
                  <div
                    key={item.id}
                    data-pool-id={item.id}
                    data-pool-title={item.title}
                    data-pool-mins={item.minutes}
                    title="Drag onto any calendar time slot, or click + to auto-fit today"
                    className="fc-external-pool-item group flex cursor-grab items-center justify-between gap-2 rounded-lg border bg-background px-2.5 py-1.5 text-xs transition-all hover:border-primary/40 hover:shadow-sm active:cursor-grabbing"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.dotColor }}
                      />
                      <span className="truncate font-medium text-foreground">
                        {item.title}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {item.minutes}m
                      </span>
                      <button
                        type="button"
                        onClick={() => onQuickSchedulePoolTask(item)}
                        title="Auto-schedule into earliest open slot today"
                        className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-primary group-hover:opacity-100"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemovePoolTask(item.id)}
                        title="Remove draft"
                        className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-destructive group-hover:opacity-100"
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

        {/* 3. CALENDAR FEEDS & VISIBILITY */}
        <section className="mt-auto flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-sm">
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-emerald-500" />
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {language === "vi"
                ? "Danh mục hiển thị"
                : "Calendars & Visibility"}
            </h3>
          </div>

          <div className="space-y-2 pt-0.5 text-xs">
            {(
              [
                {
                  key: "fixed",
                  label:
                    language === "vi"
                      ? "Lịch học cố định"
                      : "Fixed Lectures & Labs",
                  color: "#71717a",
                },
                {
                  key: "study",
                  label:
                    language === "vi"
                      ? "Ôn tập & Luyện thi"
                      : "Study & Exam Prep",
                  color: "#2383E2",
                },
                {
                  key: "coding",
                  label:
                    language === "vi"
                      ? "Thực hành & Bài tập"
                      : "Homework & Coding Labs",
                  color: "#8b5cf6",
                },
                {
                  key: "personal",
                  label:
                    language === "vi"
                      ? "Hoạt động cá nhân"
                      : "Personal Commitments",
                  color: "#10b981",
                },
              ] as const
            ).map((feed) => (
              <label
                key={feed.key}
                className="flex cursor-pointer items-center justify-between rounded-md px-1 py-0.5 hover:bg-muted/50"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: feed.color }}
                  />
                  <span className="text-foreground">{feed.label}</span>
                </span>
                <Switch
                  checked={feedVisibility[feed.key]}
                  onCheckedChange={(v) => onToggleFeed(feed.key, v)}
                />
              </label>
            ))}
          </div>
        </section>
      </div>
    </motion.aside>
  );
};
