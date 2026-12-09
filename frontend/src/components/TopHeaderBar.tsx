import React, { useRef } from "react";
import { motion } from "framer-motion";
import {
  Calendar,
  CalendarOff,
  Download,
  FlaskConical,
  Moon,
  PanelLeft,
  Pause,
  Play,
  Redo2,
  Sparkles,
  Sun,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn, pad2 } from "@/lib/utils";

export type WorkspaceMode = "schedule" | "lab";

export interface FocusTimerState {
  active: boolean;
  running: boolean;
  taskTitle: string;
  totalSeconds: number;
  remainingSeconds: number;
}

interface TopHeaderBarProps {
  mode: WorkspaceMode;
  onSelectMode: (m: WorkspaceMode) => void;
  leftCollapsed: boolean;
  onToggleLeft: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo: () => void;
  onRedo: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  language: "en" | "vi";
  onToggleLanguage: () => void;
  onOpenBusyModal: () => void;
  onExportIcs: () => void;
  onImportIcsFile: (file: File) => void;
  focus: FocusTimerState;
  onTogglePauseFocus: () => void;
  onStopFocus: () => void;
}

export const TopHeaderBar: React.FC<TopHeaderBarProps> = ({
  mode,
  onSelectMode,
  leftCollapsed,
  onToggleLeft,
  rightOpen,
  onToggleRight,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  theme,
  onToggleTheme,
  language,
  onToggleLanguage,
  onOpenBusyModal,
  onExportIcs,
  onImportIcsFile,
  focus,
  onTogglePauseFocus,
  onStopFocus,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const rem = Math.max(0, focus.remainingSeconds);
  const focusMM = pad2(Math.floor(rem / 60));
  const focusSS = pad2(rem % 60);

  return (
    <header className="sticky top-0 z-40 flex h-12 shrink-0 items-center justify-between gap-3 border-b bg-background/90 px-3.5 backdrop-blur-md">
      {/* Left: Rail Toggle + App Brand + 2-Mode Switcher (Schedule | Algorithm Lab) */}
      <div className="flex min-w-0 items-center gap-2.5">
        {mode === "schedule" && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={onToggleLeft}
                aria-label="Toggle Left Navigator (Ctrl+\)"
                className={cn(
                  "h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground",
                  leftCollapsed && "bg-primary/10 text-primary"
                )}
              >
                <PanelLeft className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {leftCollapsed
                ? "Expand Navigator (Ctrl+\\)"
                : "Collapse Navigator (Ctrl+\\)"}
            </TooltipContent>
          </Tooltip>
        )}

        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-sm">
            <Calendar className="h-3.5 w-3.5" />
          </div>
          <h1 className="truncate text-xs font-semibold tracking-tight text-foreground sm:text-[13px]">
            Academic Personal Productivity Assistant
          </h1>
        </div>

        <nav
          role="tablist"
          aria-label="Workspace View"
          className="ml-1 inline-flex items-center rounded-lg border bg-muted/65 p-0.5"
        >
          {(
            [
              {
                id: "schedule",
                label: language === "vi" ? "Lịch biểu" : "Schedule",
                icon: <Calendar className="h-3.5 w-3.5" />,
              },
              {
                id: "lab",
                label:
                  language === "vi"
                    ? "Phân tích Thuật toán"
                    : "Algorithm & Analytics",
                icon: <FlaskConical className="h-3.5 w-3.5" />,
              },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectMode(tab.id)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="top-mode-pill"
                    transition={{ type: "spring", stiffness: 460, damping: 35 }}
                    className="absolute inset-0 rounded-md border border-border/60 bg-card shadow-sm"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  {tab.icon}
                  <span>{tab.label}</span>
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Center: Dynamic Island Focus Timer Pill (when active) */}
      {focus.active && (
        <div className="hidden items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1 text-xs md:inline-flex">
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              focus.running ? "animate-pulse bg-primary" : "bg-amber-500"
            )}
          />
          <span className="max-w-[150px] truncate font-medium text-foreground">
            {focus.taskTitle}
          </span>
          <span className="font-mono font-bold tabular-nums text-primary">
            {focusMM}:{focusSS}
          </span>
          <button
            type="button"
            onClick={onTogglePauseFocus}
            className="rounded p-0.5 text-foreground hover:bg-primary/15"
            title={focus.running ? "Pause" : "Resume"}
          >
            {focus.running ? (
              <Pause className="h-3 w-3" />
            ) : (
              <Play className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={onStopFocus}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            title="End Focus Timer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Right: Clean Action Controls + AI Copilot Toggle */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo (Ctrl+Z)"
                className="h-6 w-6"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo (Ctrl+Y)"
                className="h-6 w-6"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : "Redo (Ctrl+Y)"}
            </TooltipContent>
          </Tooltip>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={onOpenBusyModal}
          className="h-7 px-2.5 text-xs"
        >
          <CalendarOff className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="hidden lg:inline">
            {language === "vi" ? "Chặn giờ bận" : "Block Busy Time"}
          </span>
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".ics,text/calendar"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportIcsFile(file);
            e.target.value = "";
          }}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              className="hidden h-7 px-2 text-xs sm:inline-flex"
            >
              <Upload className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="hidden xl:inline">Import .ics</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            Import university or Google Calendar .ics timetable
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              onClick={onExportIcs}
              className="h-7 px-2 text-xs"
            >
              <Download className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="hidden xl:inline">Export .ics</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Download schedule as .ics file</TooltipContent>
        </Tooltip>

        <Button
          variant="outline"
          size="xs"
          onClick={onToggleLanguage}
          title="Switch UI & AI Language (English / Tiếng Việt)"
          className="h-7 px-2 font-mono text-[11px] font-semibold"
        >
          {language.toUpperCase()}
        </Button>

        <Button
          variant="outline"
          size="icon"
          onClick={onToggleTheme}
          aria-label="Toggle Light and Dark theme"
          className="h-7 w-7"
        >
          {theme === "dark" ? (
            <Sun className="h-3.5 w-3.5" />
          ) : (
            <Moon className="h-3.5 w-3.5" />
          )}
        </Button>

        <Button
          variant={rightOpen ? "default" : "outline"}
          size="sm"
          onClick={onToggleRight}
          title="Toggle AI Scheduling Copilot (Ctrl+J)"
          className="h-7 gap-1.5 px-2.5 text-xs"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>{language === "vi" ? "Trợ lý AI" : "AI Copilot"}</span>
        </Button>
      </div>
    </header>
  );
};
