import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Bell,
  Calendar,
  CalendarOff,
  BarChart3,
  Download,
  FileText,
  Moon,
  PanelLeft,
  Redo2,
  Settings,
  Sun,
  Undo2,
  Volume2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn, pad2 } from "@/lib/utils";
import type { NotificationItem } from "@/types";

export type WorkspaceTab = "calendar" | "notes" | "stats" | "settings";

interface TopHeaderBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo: () => void;
  onRedo: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  language: "en" | "vi";
  onOpenBusyModal: () => void;
  onExportIcs: () => void;
  notifications: NotificationItem[];
  onMarkAllNotificationsRead: () => void;
  onClearNotifications: () => void;
  leadMinutes: number;
  onChangeLeadMinutes: (mins: number) => void;
  soundEnabled: boolean;
  onChangeSoundEnabled: (v: boolean) => void;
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
  activeTab,
  onSelectTab,
  sidebarCollapsed,
  onToggleSidebar,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  theme,
  onToggleTheme,
  language,
  onOpenBusyModal,
  onExportIcs,
  notifications,
  onMarkAllNotificationsRead,
  onClearNotifications,
  leadMinutes,
  onChangeLeadMinutes,
  soundEnabled,
  onChangeSoundEnabled,
  onTestAlert,
}) => {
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

  const tabs: { id: WorkspaceTab; label: string; icon: React.ReactNode }[] = [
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
    <header className="sticky top-0 z-40 flex h-12 w-full items-center justify-between gap-3 border-b bg-background/85 px-4 backdrop-blur-md">
      {/* Left: Sidebar Toggle + App Brand + 4-Tab Segmented Navigation */}
      <div className="flex min-w-0 items-center gap-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              onClick={onToggleSidebar}
              aria-label={
                sidebarCollapsed
                  ? "Expand Sidebar (Ctrl+\\)"
                  : "Toggle Sidebar (Ctrl+\\)"
              }
              className={cn(
                "h-7 w-7 shrink-0",
                sidebarCollapsed &&
                  "border-primary/40 bg-primary/10 text-primary"
              )}
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {sidebarCollapsed
              ? "Expand Sidebar (Ctrl+\\)"
              : "Toggle Sidebar (Ctrl+\\)"}
          </TooltipContent>
        </Tooltip>

        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Calendar className="h-3.5 w-3.5" />
          </div>
          <h1 className="truncate text-xs font-semibold tracking-tight text-foreground sm:text-[13px]">
            Academic Personal Productivity Assistant
          </h1>
        </div>

        <nav
          role="tablist"
          aria-label="Workspace Navigation"
          className="hidden items-center rounded-lg border bg-muted/60 p-0.5 md:inline-flex"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectTab(tab.id)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="ws-active-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 34 }}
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

      {/* Right: Undo/Redo, Clock, Notifications, Block Busy Time, Export .ics, Theme */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo (Ctrl+Z)"
                className="h-6 px-2 text-[11px]"
              >
                <Undo2 className="h-3 w-3" />
                <span className="hidden lg:inline">
                  {language === "vi" ? "Hoàn tác" : "Undo"}
                </span>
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
                size="xs"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo (Ctrl+Y)"
                className="h-6 px-2 text-[11px]"
              >
                <Redo2 className="h-3 w-3" />
                <span className="hidden lg:inline">
                  {language === "vi" ? "Làm lại" : "Redo"}
                </span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : "Redo (Ctrl+Y)"}
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="hidden items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1 font-mono text-[11px] text-muted-foreground xl:inline-flex">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
          <span>{clockText}</span>
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="relative h-7 w-7"
              aria-label="Notifications & Reminder Settings"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-80 p-3" align="end">
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-xs font-semibold">
                Notifications & Alerts
              </span>
              <div className="flex items-center gap-2 text-[11px]">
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

            <div className="my-2.5 space-y-2 rounded-lg border bg-muted/40 p-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Reminder lead time</span>
                <select
                  value={leadMinutes}
                  onChange={(e) => onChangeLeadMinutes(Number(e.target.value))}
                  className="rounded border bg-card px-2 py-0.5 text-xs"
                >
                  <option value={5}>5m before</option>
                  <option value={10}>10m before</option>
                  <option value={15}>15m before</option>
                  <option value={30}>30m before</option>
                  <option value={0}>At start</option>
                </select>
              </div>
              <div className="flex items-center justify-between">
                <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(e) => onChangeSoundEnabled(e.target.checked)}
                    className="rounded"
                  />
                  <Volume2 className="h-3 w-3" />
                  <span>Audio chime</span>
                </label>
                <button
                  type="button"
                  onClick={onTestAlert}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  Test chime
                </button>
              </div>
            </div>

            <div className="max-h-48 space-y-1.5 overflow-y-auto">
              {notifications.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No recent notifications.
                </p>
              ) : (
                notifications.slice(0, 15).map((n) => (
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
          <span className="hidden sm:inline">
            {language === "vi" ? "Chặn giờ bận" : "Block Busy Time"}
          </span>
        </Button>

        <Button
          variant="outline"
          size="sm"
          onClick={onExportIcs}
          className="h-7 px-2.5 text-xs"
        >
          <Download className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="hidden sm:inline">Export .ics</span>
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
      </div>
    </header>
  );
};
