import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Pause, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pad2 } from "@/lib/utils";

export interface FocusTimerState {
  active: boolean;
  running: boolean;
  taskTitle: string;
  slotLabel?: string;
  totalSeconds: number;
  remainingSeconds: number;
}

interface PipFocusHudProps {
  focus: FocusTimerState;
  language?: "en" | "vi";
  onTogglePause: () => void;
  onClose: () => void;
}

export const PipFocusHud: React.FC<PipFocusHudProps> = ({
  focus,
  language = "en",
  onTogglePause,
  onClose,
}) => {
  const rem = Math.max(0, focus.remainingSeconds);
  const mins = Math.floor(rem / 60);
  const secs = rem % 60;
  const pct = Math.max(
    0,
    Math.min(100, Math.round((rem / Math.max(1, focus.totalSeconds)) * 100))
  );

  return (
    <AnimatePresence>
      {focus.active && (
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 18, scale: 0.96 }}
          transition={{ duration: 0.2 }}
          className="fixed bottom-4 right-4 z-50 w-72 rounded-xl border border-primary/35 bg-popover/95 p-3.5 shadow-xl backdrop-blur-md"
          role="region"
          aria-label="Picture-in-Picture Focus Mode"
        >
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span
                className={
                  focus.running
                    ? "h-2 w-2 animate-pulse rounded-full bg-primary"
                    : "h-2 w-2 rounded-full bg-amber-500"
                }
              />
              {language === "vi" ? "CHẾ ĐỘ TẬP TRUNG" : "FOCUS MODE ACTIVE"}
            </span>
            <span
              className={
                focus.running
                  ? "rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-600 dark:text-emerald-400"
                  : "rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] text-amber-600 dark:text-amber-400"
              }
            >
              {focus.running ? "LIVE" : "PAUSED"}
            </span>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-foreground">
                {focus.taskTitle}
              </div>
              <div className="font-mono text-[10.5px] text-muted-foreground">
                {focus.slotLabel ||
                  (language === "vi" ? "Còn lại" : "Time left") +
                    `: ${pad2(mins)}:${pad2(secs)}`}
              </div>
            </div>
            <div className="font-mono text-xl font-bold tabular-nums text-primary">
              {pad2(mins)}:{pad2(secs)}
            </div>
          </div>

          <div className="my-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="xs"
              onClick={onTogglePause}
              className="flex-1"
            >
              {focus.running ? (
                <>
                  <Pause className="h-3 w-3" />
                  <span>{language === "vi" ? "Tạm dừng" : "Pause"}</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" />
                  <span>{language === "vi" ? "Tiếp tục" : "Resume"}</span>
                </>
              )}
            </Button>
            <Button variant="default" size="xs" onClick={onClose}>
              <X className="h-3 w-3" />
              <span>{language === "vi" ? "Tắt Focus" : "Close"}</span>
            </Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
