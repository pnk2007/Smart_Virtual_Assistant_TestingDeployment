import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toLocalDateIso(dt: Date = new Date()): string {
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

export function toLocalDateTimeIso(dt: Date = new Date()): string {
  return `${toLocalDateIso(dt)}T${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())}`;
}

export function getMondayIso(dt: Date = new Date()): string {
  const day = dt.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const mon = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + diff);
  return toLocalDateIso(mon);
}

export function addDaysIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  return toLocalDateIso(new Date(y, m - 1, d + days));
}

export function formatTimeRange(startIso: string, endIso: string): string {
  return `${startIso.slice(11, 16)} – ${endIso.slice(11, 16)}`;
}

export type BlockCategoryKey = "study" | "coding" | "personal" | "fixed";

export function classifyBlockCategory(
  title: string,
  kind: "scheduled" | "fixed" = "scheduled",
  slotCategory = "",
  entryType = ""
): {
  key: BlockCategoryKey;
  label: string;
  dotColor: string;
} {
  const low = (title || "").toLowerCase();
  if (entryType === "personal_commitment") {
    return { key: "personal", label: "Personal", dotColor: "#10b981" };
  }
  if (kind === "fixed") {
    if (slotCategory === "lab" || /\b(thực hành|lab|oop|dsa)\b/.test(low)) {
      return { key: "coding", label: "University Lab", dotColor: "#8b5cf6" };
    }
    return { key: "fixed", label: "Fixed Class", dotColor: "#71717a" };
  }
  if (
    /\b(c\+\+|python|java|oop|dsa|ctdl|lab|code|coding|homework|assignment|debug|docker|fastapi|sql|git|thực hành|lập trình|bài tập)\b/.test(
      low
    )
  ) {
    return { key: "coding", label: "Coding & Labs", dotColor: "#8b5cf6" };
  }
  if (
    /\b(study|exam|midterm|final|quiz|calculus|algebra|physics|chemistry|biology|math|lecture|review|read|reading|chapter|textbook|slide|slides|notes|essay|report|thesis|research|problem set|revision|ôn|ôn thi|ôn tập|giữa kỳ|cuối kỳ|giải tích|đại số|vật lý|mạng máy tính|giáo trình|đọc|chương|báo cáo|tiểu luận|tiếng anh|ielts|toeic|architecture)\b/.test(
      low
    )
  ) {
    return { key: "study", label: "Study & Prep", dotColor: "#2383E2" };
  }
  return { key: "personal", label: "Personal", dotColor: "#10b981" };
}
