import React from "react";
import { ArrowLeft, Bell, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { AlertScope } from "@/components/TopHeaderBar";

interface SettingsWorkspaceProps {
  language: "en" | "vi";
  onChangeLanguage: (lang: "en" | "vi") => void;
  theme: "light" | "dark";
  onChangeTheme: (theme: "light" | "dark") => void;
  fontScale: number;
  onChangeFontScale: (scale: number) => void;
  slotZoomPx: number;
  onChangeSlotZoomPx: (px: number) => void;
  leadMinutes: number;
  onChangeLeadMinutes: (mins: number) => void;
  alertScope: AlertScope;
  onChangeAlertScope: (scope: AlertScope) => void;
  soundEnabled: boolean;
  onChangeSoundEnabled: (v: boolean) => void;
  desktopAlertsEnabled: boolean;
  onToggleDesktopAlerts: () => void;
  onTestAlert: () => void;
  focusDefaultMinutes: number;
  onChangeFocusDefaultMinutes: (mins: number) => void;
  onBackToCalendar: () => void;
}

export const SettingsWorkspace: React.FC<SettingsWorkspaceProps> = ({
  language,
  onChangeLanguage,
  theme,
  onChangeTheme,
  fontScale,
  onChangeFontScale,
  slotZoomPx,
  onChangeSlotZoomPx,
  leadMinutes,
  onChangeLeadMinutes,
  alertScope,
  onChangeAlertScope,
  soundEnabled,
  onChangeSoundEnabled,
  desktopAlertsEnabled,
  onToggleDesktopAlerts,
  onTestAlert,
  focusDefaultMinutes,
  onChangeFocusDefaultMinutes,
  onBackToCalendar,
}) => {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5 sm:p-7">
      <div className="flex items-center justify-between border-b pb-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            {language === "vi"
              ? "Tùy chỉnh & Cài đặt không gian làm việc"
              : "Workspace Preferences & Settings"}
          </h2>
          <p className="text-xs text-muted-foreground">
            Configure bilingual NLU replies, typography scale, theme surfaces,
            FullCalendar density, notifications, and Focus Mode defaults.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onBackToCalendar}>
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>
            {language === "vi" ? "Quay lại Lịch biểu" : "Back to Calendar"}
          </span>
        </Button>
      </div>

      <div className="space-y-3">
        {/* 1. Language */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Interface &amp; AI Assistant Language</CardTitle>
              <CardDescription>
                Synchronizes UI labels and AI scheduling assistant replies so
                languages never mix.
              </CardDescription>
            </div>
            <select
              value={language}
              onChange={(e) =>
                onChangeLanguage(e.target.value as "en" | "vi")
              }
              className="rounded-md border bg-background px-3 py-1.5 text-xs font-medium"
            >
              <option value="en">English (Default)</option>
              <option value="vi">Tiếng Việt</option>
            </select>
          </CardHeader>
        </Card>

        {/* 2. Theme */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Workspace Theme</CardTitle>
              <CardDescription>
                High-contrast Linear / Notion Minimalist Light and Dark
                surfaces.
              </CardDescription>
            </div>
            <select
              value={theme}
              onChange={(e) =>
                onChangeTheme(e.target.value as "light" | "dark")
              }
              className="rounded-md border bg-background px-3 py-1.5 text-xs font-medium"
            >
              <option value="dark">Dark Mode</option>
              <option value="light">Light Mode</option>
            </select>
          </CardHeader>
        </Card>

        {/* 3. Font Scale */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Typography &amp; Font Size Scale</CardTitle>
              <CardDescription>
                Scale workspace text legibility from 90% up to 125%.
              </CardDescription>
            </div>
            <select
              value={fontScale}
              onChange={(e) => onChangeFontScale(Number(e.target.value))}
              className="rounded-md border bg-background px-3 py-1.5 text-xs font-medium"
            >
              <option value={0.9}>90% (Compact)</option>
              <option value={0.95}>95%</option>
              <option value={1}>100% (Default)</option>
              <option value={1.1}>110% (Large)</option>
              <option value={1.2}>120% (Extra Large)</option>
              <option value={1.25}>125% (Accessibility)</option>
            </select>
          </CardHeader>
        </Card>

        {/* 4. Calendar Density */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Timetable Vertical Hour Zoom</CardTitle>
              <CardDescription>
                Adjust 24-hour grid slot height (also controllable via Ctrl +
                Scroll on the calendar).
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={20}
                max={46}
                step={2}
                value={slotZoomPx}
                onChange={(e) => onChangeSlotZoomPx(Number(e.target.value))}
                className="w-28"
              />
              <span className="w-12 text-right font-mono text-xs font-semibold">
                {Math.round((slotZoomPx / 26) * 100)}%
              </span>
            </div>
          </CardHeader>
        </Card>

        {/* 5. Notifications & Sound Chime */}
        <Card>
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <CardTitle>Notifications &amp; Approach Alerts</CardTitle>
                <CardDescription>
                  Lead time, alert scope, two-tone Web Audio chime, and OS
                  browser notifications.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="xs"
                  onClick={onToggleDesktopAlerts}
                >
                  <Bell className="h-3 w-3" />
                  <span>
                    Desktop Alerts: {desktopAlertsEnabled ? "On" : "Off"}
                  </span>
                </Button>
                <Button variant="outline" size="xs" onClick={onTestAlert}>
                  <Volume2 className="h-3 w-3 text-primary" />
                  <span>Test Chime</span>
                </Button>
              </div>
            </div>

            <div className="grid gap-3 border-t pt-3 text-xs sm:grid-cols-3">
              <div className="space-y-1">
                <span className="text-muted-foreground">Reminder Lead Time</span>
                <select
                  value={leadMinutes}
                  onChange={(e) =>
                    onChangeLeadMinutes(Number(e.target.value))
                  }
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                >
                  <option value={0}>At start time</option>
                  <option value={5}>5 mins before</option>
                  <option value={10}>10 mins before</option>
                  <option value={15}>15 mins before</option>
                  <option value={30}>30 mins before</option>
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-muted-foreground">Alert Scope</span>
                <select
                  value={alertScope}
                  onChange={(e) =>
                    onChangeAlertScope(e.target.value as AlertScope)
                  }
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                >
                  <option value="both">Study + Fixed Classes</option>
                  <option value="study">Scheduled Study Only</option>
                  <option value="fixed">Fixed Classes Only</option>
                </select>
              </div>

              <div className="flex items-end pb-1.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(e) => onChangeSoundEnabled(e.target.checked)}
                    className="rounded"
                  />
                  <span>Enable Web Audio Chime</span>
                </label>
              </div>
            </div>
          </CardHeader>
        </Card>

        {/* 6. Focus Mode Defaults */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Picture-in-Picture Focus Mode Default</CardTitle>
              <CardDescription>
                Choose whether Focus Mode counts down the block&apos;s exact
                duration or a fixed Pomodoro interval.
              </CardDescription>
            </div>
            <select
              value={focusDefaultMinutes}
              onChange={(e) =>
                onChangeFocusDefaultMinutes(Number(e.target.value))
              }
              className="rounded-md border bg-background px-3 py-1.5 text-xs font-medium"
            >
              <option value={0}>Match Task Duration</option>
              <option value={25}>25 mins (Pomodoro)</option>
              <option value={45}>45 mins (Deep Work)</option>
              <option value={60}>60 mins (1 Hour)</option>
            </select>
          </CardHeader>
        </Card>
      </div>
    </main>
  );
};
