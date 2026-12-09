import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowUp,
  Check,
  ChevronRight,
  FlaskConical,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "@/types";

interface RightCopilotDrawerProps {
  open: boolean;
  onClose: () => void;
  language: "en" | "vi";
  messages: ChatMessage[];
  isThinking: boolean;
  onSendPrompt: (text: string) => void;
  onClearChat: () => void;
  onSeedDemoWeek: () => void;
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
}

const STARTERS_EN = [
  "Study Calculus II midterm 4 hours before Saturday at 20:00",
  "Finish OOP Lab 90 mins tonight at 8pm",
  "go gym about 1 hour daily",
  "What free slots do I have this week?",
];

const STARTERS_VI = [
  "Ôn tập Giải tích 4 tiếng trước 20h thứ Bảy",
  "Làm lab OOP 90 phút tối nay lúc 8h tối",
  "tập gym khoảng 1 tiếng mỗi ngày",
  "Tuần này mình còn trống buổi tối nào không?",
];

export const RightCopilotDrawer: React.FC<RightCopilotDrawerProps> = ({
  open,
  onClose,
  language,
  messages,
  isThinking,
  onSendPrompt,
  onClearChat,
  onSeedDemoWeek,
  calloutResponse,
  onDismissCallout,
  onReplyClarification,
  onApproveProposal,
  onRejectProposal,
  onResolveOverload,
  onSubmitManualTask,
}) => {
  const [input, setInput] = useState("");
  const [clarifyInput, setClarifyInput] = useState("");
  const [manualTitle, setManualTitle] = useState("");
  const [manualMins, setManualMins] = useState(60);
  const [manualImp, setManualImp] = useState(3);
  const [manualDeadline, setManualDeadline] = useState("");

  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [messages, isThinking, calloutResponse]);

  const submit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = input.trim();
    if (!clean || isThinking) return;
    setInput("");
    onSendPrompt(clean);
  };

  const starters = language === "vi" ? STARTERS_VI : STARTERS_EN;

  return (
    <motion.aside
      initial={false}
      animate={{
        width: open ? 356 : 0,
        opacity: open ? 1 : 0,
      }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      style={{ backgroundColor: "var(--rail-bg)" }}
      className={cn(
        "shrink-0 overflow-hidden border-l",
        !open && "pointer-events-none border-l-0"
      )}
      aria-label="AI Scheduling Copilot"
    >
      <div className="flex h-[calc(100vh-3rem)] w-[356px] flex-col">
        {/* Drawer Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b px-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            <span className="text-xs font-semibold tracking-tight">
              {language === "vi"
                ? "Trợ lý lập lịch AI"
                : "AI Scheduling Copilot"}
            </span>
            <Badge
              variant={isThinking ? "violet" : "emerald"}
              className="px-1.5 py-0 font-mono text-[9.5px]"
            >
              {isThinking ? "SOLVING" : "READY"}
            </Badge>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onClearChat}
              title="Clear conversation"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close Copilot (Ctrl+J)"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Full-Height Conversation Stream */}
        <div
          ref={feedRef}
          role="log"
          aria-live="polite"
          className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-3.5"
        >
          {messages.map((msg) =>
            msg.role === "user" ? (
              <div
                key={msg.id}
                className="max-w-[86%] self-end rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-xs font-medium leading-relaxed text-primary-foreground shadow-sm"
              >
                {msg.text}
              </div>
            ) : (
              <div
                key={msg.id}
                className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-xs shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <Badge
                    variant={
                      msg.tone === "error"
                        ? "rose"
                        : msg.tone === "warn"
                        ? "amber"
                        : msg.tone === "commitment"
                        ? "emerald"
                        : "blue"
                    }
                    className="font-mono text-[9.5px] uppercase"
                  >
                    {msg.badge || "ASSISTANT"}
                  </Badge>
                  {msg.blocksCreated ? (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      +{msg.blocksCreated} session(s)
                    </span>
                  ) : null}
                </div>

                <p className="leading-relaxed text-foreground">{msg.text}</p>

                {/* Visible 4-Stage Pipeline Trace (Shows off 5-person engineering!) */}
                {msg.pipeline && msg.pipeline.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 border-t pt-2 font-mono text-[9.5px] text-muted-foreground">
                    {msg.pipeline.map((step, i) => (
                      <React.Fragment key={step.stage}>
                        <span
                          title={step.detail}
                          className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-foreground/85"
                        >
                          <Check className="h-2.5 w-2.5 text-emerald-500" />
                          <span>{step.stage}</span>
                        </span>
                        {i < msg.pipeline!.length - 1 && (
                          <ChevronRight className="h-2.5 w-2.5 opacity-50" />
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>
            )
          )}

          {isThinking && (
            <div className="flex items-center gap-2 rounded-xl border bg-card p-3 text-xs text-muted-foreground shadow-sm">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              <span>
                Running Guardrails &rarr; NLU &rarr; DAG + Anti-Greedy Solver...
              </span>
            </div>
          )}

          {/* Inline Interactive Callout (Clarification, Approval, Overload, Manual) */}
          {calloutResponse && (
            <div className="space-y-2.5 rounded-xl border border-primary/35 bg-primary/5 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">
                  {calloutResponse.status === "CLARIFICATION_NEEDED"
                    ? "Quick Clarification Needed"
                    : calloutResponse.status === "PENDING_APPROVAL"
                    ? "Approve Task Decomposition"
                    : calloutResponse.status === "OVERLOAD"
                    ? "Capacity Overload Resolution"
                    : "Manual Task Entry"}
                </span>
                <button
                  type="button"
                  onClick={onDismissCallout}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {calloutResponse.status === "CLARIFICATION_NEEDED" && (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={clarifyInput}
                    onChange={(e) => setClarifyInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && clarifyInput.trim()) {
                        onReplyClarification(clarifyInput.trim());
                        setClarifyInput("");
                      }
                    }}
                    placeholder="e.g., Friday at 18:00, 90 minutes"
                    className="flex-1 rounded-md border bg-card px-2.5 py-1.5 text-xs outline-none focus:border-primary"
                  />
                  <Button
                    size="sm"
                    onClick={() => {
                      if (!clarifyInput.trim()) return;
                      onReplyClarification(clarifyInput.trim());
                      setClarifyInput("");
                    }}
                  >
                    Reply
                  </Button>
                </div>
              )}

              {calloutResponse.status === "PENDING_APPROVAL" && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={onApproveProposal}>
                    Commit Study Sessions
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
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
                    Defer Lower-Priority
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => onResolveOverload("extend_horizon")}
                  >
                    Extend Horizon (+3d)
                  </Button>
                </div>
              )}

              {calloutResponse.status === "FALLBACK" && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="Task title"
                    className="w-full rounded border bg-card px-2.5 py-1.5 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min={15}
                      max={720}
                      value={manualMins}
                      onChange={(e) => setManualMins(Number(e.target.value))}
                      className="rounded border bg-card px-2 py-1.5 text-xs"
                    />
                    <select
                      value={manualImp}
                      onChange={(e) => setManualImp(Number(e.target.value))}
                      className="rounded border bg-card px-2 py-1.5 text-xs"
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
                    className="w-full rounded border bg-card px-2 py-1.5 text-xs"
                  />
                  <Button
                    size="sm"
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
                    Add Task
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Dock: Quick Starters + Composer */}
        <div className="border-t bg-card/60 p-3">
          <div className="mb-2 flex flex-wrap gap-1">
            <button
              type="button"
              onClick={onSeedDemoWeek}
              className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/15"
            >
              <FlaskConical className="h-2.5 w-2.5" />
              <span>Seed 4-Course Demo</span>
            </button>
            {starters.slice(0, 2).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setInput(s)}
                className="max-w-[165px] truncate rounded-md border bg-background px-2 py-0.5 text-[10.5px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
                title={s}
              >
                {s}
              </button>
            ))}
          </div>

          <form
            onSubmit={submit}
            className="rounded-xl border bg-background p-2.5 shadow-sm transition-all focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15"
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={
                language === "vi"
                  ? "Yêu cầu xếp lịch bằng Tiếng Việt hoặc Tiếng Anh..."
                  : "Schedule tasks, habits, or ask for free slots..."
              }
              className="w-full resize-none bg-transparent text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <div className="mt-1.5 flex items-center justify-between">
              <span className="font-mono text-[10px] text-muted-foreground">
                Enter &crarr; to send
              </span>
              <Button
                type="submit"
                size="icon"
                disabled={!input.trim() || isThinking}
                aria-label="Send message"
                className="h-7 w-7 rounded-full"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
            </div>
          </form>
        </div>
      </div>
    </motion.aside>
  );
};
