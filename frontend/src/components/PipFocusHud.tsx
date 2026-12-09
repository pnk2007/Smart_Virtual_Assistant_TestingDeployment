import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Pause, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pad2 } from "@/lib/utils";

export interface FocusHudState {
  active: boolean;
  running: boolean;
  taskTitle: string;
  totalSeconds: number;
  remainingSeconds: number;
}

interface PipFocusHudProps {
  focus: FocusHudState;
  onTogglePause: () => void;
  onClose: () => void;
}

export const PipFocusHud: React.FC<PipFocusHudProps> = ({
  focus,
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
          initial={{ opacity: 0, y: 20, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          className="fixed bottom-4 right-4 z-50 w-72 rounded-xl border border-primary/35 bg-popover/95 p-3.5 shadow-xl backdrop-blur-md"
          role="region"
          aria-label="Picture-in-Picture Focus Timer"
        >
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-primary" />
              Focus Mode
            </span>
            <span
              className={
                focus.running ? "text-emerald-500" : "text-amber-500"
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
              <div className="font-mono text-[11px] text-muted-foreground">
                Time left: {pad2(mins)}:{pad2(secs)}
              </div>
            </div>
            <div className="font-mono text-xl font-bold text-primary">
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
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" />
                  <span>Resume</span>
                </>
              )}
            </Button>
            <Button variant="default" size="xs" onClick={onClose}>
              <X className="h-3 w-3" />
              <span>Close</span>
            </Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
