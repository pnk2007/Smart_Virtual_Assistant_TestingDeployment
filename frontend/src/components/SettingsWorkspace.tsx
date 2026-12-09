import React from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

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
            Configure bilingual NLU replies, typography scale, appearance, and
            FullCalendar density.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onBackToCalendar}>
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Calendar</span>
        </Button>
      </div>

      <div className="space-y-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Interface & AI Assistant Language</CardTitle>
              <CardDescription>
                Synchronizes UI labels and AI scheduling assistant responses.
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

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Workspace Theme</CardTitle>
              <CardDescription>
                Clean Linear / Notion Minimalist Light and Dark surfaces.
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

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Typography & UI Scale</CardTitle>
              <CardDescription>
                Adjust root font size across calendar blocks, chat, and notes.
              </CardDescription>
            </div>
            <select
              value={String(fontScale)}
              onChange={(e) => onChangeFontScale(Number(e.target.value))}
              className="rounded-md border bg-background px-3 py-1.5 text-xs font-medium"
            >
              <option value="0.92">Compact (92%)</option>
              <option value="1">Default (100%)</option>
              <option value="1.08">Comfortable (108%)</option>
              <option value="1.16">Large (116%)</option>
            </select>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>24-Hour Timetable Row Density</CardTitle>
              <CardDescription>
                You can also hold Ctrl + Scroll directly over the Week calendar.
              </CardDescription>
            </div>
            <select
              value={String(slotZoomPx)}
              onChange={(e) => onChangeSlotZoomPx(Number(e.target.value))}
              className="rounded-md border bg-background px-3 py-1.5 text-xs font-medium"
            >
              <option value="22">Compact</option>
              <option value="28">Standard</option>
              <option value="36">Spacious</option>
              <option value="44">Detailed</option>
            </select>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Default Reminder Lead Time</CardTitle>
              <CardDescription>
                Minutes before an upcoming session triggers an approach alert.
              </CardDescription>
            </div>
            <select
              value={String(leadMinutes)}
              onChange={(e) => onChangeLeadMinutes(Number(e.target.value))}
              className="rounded-md border bg-background px-3 py-1.5 text-xs font-medium"
            >
              <option value="5">5 mins before</option>
              <option value="10">10 mins before</option>
              <option value="15">15 mins before</option>
              <option value="30">30 mins before</option>
              <option value="0">At start time</option>
            </select>
          </CardHeader>
        </Card>
      </div>
    </main>
  );
};
