import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  BarChart3,
  Bell,
  Calendar,
  CalendarOff,
  Clock,
  Download,
  FileText,
  Moon,
  PanelLeft,
  Redo2,
  Settings,
  Sparkles,
  Sun,
  Undo2,
  Upload,
  Volume2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { FocusTimerState } from "@/components/PipFocusHud";
import { cn, pad2 } from "@/lib/utils";
import type { NotificationItem } from "@/types";

export type WorkspaceMode = "calendar" | "notes" | "stats" | "settings";
export type AlertScope = "both" | "study" | "fixed";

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
  // Notifications & Alerts Center
  notifications: NotificationItem[];
  onMarkAllNotificationsRead: () => void;
  onClearNotifications: () => void;
  leadMinutes: number;
  onChangeLeadMinutes: (mins: number) => void;
  alertScope: AlertScope;
  onChangeAlertScope: (scope: AlertScope) => void;
  soundEnabled: boolean;
  onChangeSoundEnabled: (v: boolean) => void;
  desktopAlertsEnabled: boolean;
  onToggleDesktopAlerts: () => void;
  onTestAlert: () => void;
}

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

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
  notifications,
  onMarkAllNotificationsRead,
  onClearNotifications,
  leadMinutes,
  onChangeLeadMinutes,
  alertScope,
  onChangeAlertScope,
  soundEnabled,
  onChangeSoundEnabled,
  desktopAlertsEnabled,
  onToggleDesktopAlerts,
  onTestAlert,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [clockText, setClockText] = useState("");

  useEffect(() => {
    const update = () => {
      const now = new Date();
      setClockText(
        `${DAY_SHORT[now.getDay()]}, ${MONTH_SHORT[now.getMonth()]} ${now.getDate()} · ${pad2(
          now.getHours()
        )}:${pad2(now.getMinutes())}`
      );
    };
    update();
    const id = setInterval(update, 15000);
    return () => clearInterval(id);
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const tabs: { id: WorkspaceMode; label: string; icon: React.ReactNode }[] = [
    {
      id: "calendar",
      label: language === "vi" ? "Lịch biểu" : "Calendar",
      icon: <Calendar className="h-3.5 w-3.5" />,
    },
    {
      id: "notes",
      label: language === "vi" ? "Ghi chú" : "Notes",
      icon: <FileText className="h-3.5 w-3.5" />,
    },
    {
      id: "stats",
      label: language === "vi" ? "Thống kê" : "Stats",
      icon: <BarChart3 className="h-3.5 w-3.5" />,
    },
    {
      id: "settings",
      label: language === "vi" ? "Cài đặt" : "Settings",
      icon: <Settings className="h-3.5 w-3.5" />,
    },
  ];

  return (
    <header className="sticky top-0 z-40 flex h-12 shrink-0 items-center justify-between gap-2.5 border-b bg-background/90 px-3.5 backdrop-blur-md">
      {/* Left: Collapsible Sidebar Toggle + Brand + 4-Tab Switcher */}
      <div className="flex min-w-0 items-center gap-2.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={onToggleLeft}
              aria-label="Toggle Left Sidebar (Ctrl+\)"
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
              ? "Expand Sidebar (Ctrl+\\)"
              : "Toggle Sidebar (Ctrl+\\)"}
          </TooltipContent>
        </Tooltip>

        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-sm">
            <Calendar className="h-3.5 w-3.5" />
          </div>
          <h1 className="hidden truncate text-xs font-semibold tracking-tight text-foreground md:block lg:text-[13px]">
            Academic Personal Productivity Assistant
          </h1>
        </div>

        <nav
          role="tablist"
          aria-label="Workspace Mode"
          className="ml-1 inline-flex items-center rounded-lg border bg-muted/65 p-0.5"
        >
          {tabs.map((tab) => {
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

      {/* Right: Global Undo/Redo, Live Clock, Notification Bell, Busy Modal, Import/Export .ics, Language, Theme, AI Copilot */}
      <div className="flex shrink-0 items-center gap-1.5">
        {/* Global Undo / Redo across Calendar & Notes */}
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

        {/* Live Clock Pill */}
        {clockText && (
          <div className="hidden items-center gap-1.5 rounded-md border bg-muted/40 px-2.5 py-1 font-mono text-[11px] text-muted-foreground xl:inline-flex">
            <Clock className="h-3 w-3 text-primary" />
            <span>{clockText}</span>
          </div>
        )}

        {/* Notification Bell & Approach Alerts Popover */}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-label="Notifications and Approach Alerts"
              className="relative h-7 w-7"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[9.5px] font-bold text-primary-foreground">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-3">
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-xs font-semibold">
                {language === "vi"
                  ? "Thông báo & Nhắc lịch"
                  : "Notifications & Alerts"}
              </span>
              <button
                type="button"
                onClick={onToggleDesktopAlerts}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                  desktopAlertsEnabled
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "text-muted-foreground"
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    desktopAlertsEnabled
                      ? "bg-emerald-500"
                      : "bg-muted-foreground"
                  )}
                />
                <span>
                  Desktop: {desktopAlertsEnabled ? "On" : "Off"}
                </span>
              </button>
            </div>

            <div className="my-2.5 space-y-2 rounded-lg border bg-muted/40 p-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <span className="text-[10.5px] text-muted-foreground">
                    Lead time
                  </span>
                  <select
                    value={leadMinutes}
                    onChange={(e) =>
                      onChangeLeadMinutes(Number(e.target.value))
                    }
                    className="w-full rounded border bg-card px-2 py-1 text-xs"
                  >
                    <option value={5}>5m before</option>
                    <option value={10}>10m before</option>
                    <option value={15}>15m before</option>
                    <option value={30}>30m before</option>
                    <option value={0}>At start</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <span className="text-[10.5px] text-muted-foreground">
                    Alert scope
                  </span>
                  <select
                    value={alertScope}
                    onChange={(e) =>
                      onChangeAlertScope(e.target.value as AlertScope)
                    }
                    className="w-full rounded border bg-card px-2 py-1 text-xs"
                  >
                    <option value="both">Study + Classes</option>
                    <option value="study">Study Only</option>
                    <option value="fixed">Classes Only</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(e) => onChangeSoundEnabled(e.target.checked)}
                    className="rounded"
                  />
                  <Volume2 className="h-3 w-3" />
                  <span>Web Audio chime</span>
                </label>
                <button
                  type="button"
                  onClick={onTestAlert}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  Test Alert & Sound
                </button>
              </div>
            </div>

            <div className="mb-1.5 flex items-center justify-between text-[10.5px]">
              <span className="font-semibold uppercase tracking-wider text-muted-foreground">
                Activity & Reminders
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onMarkAllNotificationsRead}
                  className="text-primary hover:underline"
                >
                  Mark read
                </button>
                <span className="text-muted-foreground">·</span>
                <button
                  type="button"
                  onClick={onClearNotifications}
                  className="text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="max-h-48 space-y-1.5 overflow-y-auto">
              {notifications.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No recent notifications.
                </p>
              ) : (
                notifications.slice(0, 18).map((n) => (
                  <div
                    key={n.id}
                    className={cn(
                      "rounded-md border px-2.5 py-1.5 text-xs",
                      !n.read ? "border-primary/25 bg-primary/5" : "bg-card"
                    )}
                  >
                    <div className="font-medium text-foreground">{n.title}</div>
                    {n.detail && (
                      <div className="text-[11px] text-muted-foreground">
                        {n.detail}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </PopoverContent>
        </Popover>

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
              <span className="hidden 2xl:inline">Import .ics</span>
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

        <Tooltip>
          <TooltipTrigger asChild>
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
          </TooltipTrigger>
          <TooltipContent>
            {theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
          </TooltipContent>
        </Tooltip>

        <Button
          variant={rightOpen && mode === "calendar" ? "default" : "outline"}
          size="sm"
          onClick={onToggleRight}
          title="Toggle AI Scheduling Copilot (Ctrl+J)"
          className="h-7 gap-1.5 px-2.5 text-xs"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">
            {language === "vi" ? "Trợ lý AI" : "AI Copilot"}
          </span>
        </Button>
      </div>
    </header>
  );
};
