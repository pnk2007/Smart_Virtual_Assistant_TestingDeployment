import React, { useMemo, useState } from "react";
import {
  Bold,
  CheckSquare,
  Download,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Search,
  Strikethrough,
  Trash2,
  Type,
  Underline,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { NoteBlock, NotePage } from "@/types";

interface NotesWorkspaceProps {
  language: "en" | "vi";
  leftCollapsed: boolean;
  notes: NotePage[];
  activeNoteId: string;
  onSelectNote: (id: string) => void;
  onUpdateNotes: (nextNotes: NotePage[], actionLabel?: string) => void;
}

function toTitleCase(str: string): string {
  return str.replace(
    /\w\S*/g,
    (txt) => txt.charAt(0).toUpperCase() + txt.slice(1).toLowerCase()
  );
}

export const NotesWorkspace: React.FC<NotesWorkspaceProps> = ({
  language,
  leftCollapsed,
  notes,
  activeNoteId,
  onSelectNote,
  onUpdateNotes,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);

  const activePage = useMemo(
    () => notes.find((n) => n.id === activeNoteId) || notes[0],
    [notes, activeNoteId]
  );

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.blocks.some((b) => b.text.toLowerCase().includes(q))
    );
  }, [notes, searchQuery]);

  const updateActivePage = (
    updater: (page: NotePage) => NotePage,
    label = "Edit note"
  ) => {
    if (!activePage) return;
    const next = notes.map((n) =>
      n.id === activePage.id ? updater({ ...n, updatedAt: Date.now() }) : n
    );
    onUpdateNotes(next, label);
  };

  const applyToolbarCommand = (cmd: string) => {
    if (!activePage) return;
    const targetId =
      focusedBlockId ||
      activePage.blocks[activePage.blocks.length - 1]?.id ||
      null;

    if (
      cmd === "h1" ||
      cmd === "h2" ||
      cmd === "h3" ||
      cmd === "p" ||
      cmd === "bullet" ||
      cmd === "number" ||
      cmd === "todo" ||
      cmd === "quote"
    ) {
      if (targetId) {
        updateActivePage(
          (p) => ({
            ...p,
            blocks: p.blocks.map((b) =>
              b.id === targetId ? { ...b, type: cmd as NoteBlock["type"] } : b
            ),
          }),
          `Format block (${cmd.toUpperCase()})`
        );
      }
      return;
    }

    if (cmd === "divider") {
      const newBlk: NoteBlock = {
        id: `NB_${Date.now()}`,
        type: "divider",
        text: "",
      };
      updateActivePage(
        (p) => ({ ...p, blocks: [...p.blocks, newBlk] }),
        "Insert divider"
      );
      return;
    }

    if (
      targetId &&
      (cmd === "bold" ||
        cmd === "italic" ||
        cmd === "underline" ||
        cmd === "strike")
    ) {
      updateActivePage(
        (p) => ({
          ...p,
          blocks: p.blocks.map((b) =>
            b.id === targetId ? { ...b, [cmd]: !b[cmd] } : b
          ),
        }),
        `Toggle ${cmd}`
      );
      return;
    }

    if (
      targetId &&
      (cmd === "uppercase" || cmd === "lowercase" || cmd === "titlecase")
    ) {
      updateActivePage(
        (p) => ({
          ...p,
          blocks: p.blocks.map((b) => {
            if (b.id !== targetId) return b;
            const nextText =
              cmd === "uppercase"
                ? b.text.toUpperCase()
                : cmd === "lowercase"
                ? b.text.toLowerCase()
                : toTitleCase(b.text);
            return { ...b, text: nextText };
          }),
        }),
        `Transform case`
      );
    }
  };

  const appendBlock = (type: NoteBlock["type"] = "p") => {
    const nb: NoteBlock = {
      id: `NB_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      type,
      text: "",
      checked: false,
    };
    updateActivePage(
      (p) => ({ ...p, blocks: [...p.blocks, nb] }),
      "Add note block"
    );
    setFocusedBlockId(nb.id);
  };

  const handleExportMarkdown = () => {
    if (!activePage) return;
    const mdLines: string[] = [`# ${activePage.title}`, ""];
    let numIdx = 1;
    for (const b of activePage.blocks) {
      if (b.type === "divider") {
        mdLines.push("---");
        numIdx = 1;
        continue;
      }
      if (b.type === "h1") mdLines.push(`# ${b.text}`);
      else if (b.type === "h2") mdLines.push(`## ${b.text}`);
      else if (b.type === "h3") mdLines.push(`### ${b.text}`);
      else if (b.type === "bullet") mdLines.push(`- ${b.text}`);
      else if (b.type === "number") mdLines.push(`${numIdx++}. ${b.text}`);
      else if (b.type === "todo")
        mdLines.push(`- [${b.checked ? "x" : " "}] ${b.text}`);
      else if (b.type === "quote") mdLines.push(`> ${b.text}`);
      else mdLines.push(b.text);
      if (b.type !== "number") numIdx = 1;
    }
    const blob = new Blob([mdLines.join("\n")], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activePage.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || "study_note"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-h-[calc(100vh-3rem)] w-full flex-1 overflow-hidden">
      {/* Left Pages Sidebar */}
      {!leftCollapsed && (
        <aside
          style={{ backgroundColor: "var(--rail-bg)" }}
          className="flex w-72 shrink-0 flex-col gap-3 border-r p-4"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {language === "vi" ? "Trang ghi chú" : "Study Notes"}
            </span>
            <Button
              size="xs"
              onClick={() => {
                const newPage: NotePage = {
                  id: `NOTE_${Date.now()}`,
                  title:
                    language === "vi"
                      ? "Trang ghi chú mới"
                      : "Untitled Study Page",
                  updatedAt: Date.now(),
                  blocks: [
                    {
                      id: `NB_${Date.now()}_1`,
                      type: "h1",
                      text: "Lecture & Revision Notes",
                    },
                    {
                      id: `NB_${Date.now()}_2`,
                      type: "p",
                      text: "",
                    },
                  ],
                };
                onUpdateNotes([newPage, ...notes], "Create note page");
                onSelectNote(newPage.id);
              }}
            >
              <Plus className="h-3 w-3" />
              <span>{language === "vi" ? "Trang mới" : "New Page"}</span>
            </Button>
          </div>

          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                language === "vi" ? "Tìm trang ghi chú..." : "Search pages..."
              }
              className="w-full rounded-md border bg-card py-1.5 pl-8 pr-2.5 text-xs outline-none focus:border-primary"
            />
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto">
            {filteredNotes.map((page) => {
              const active = activePage?.id === page.id;
              return (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => onSelectNote(page.id)}
                  className={cn(
                    "flex w-full flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors",
                    active
                      ? "border-primary/35 bg-primary/10 text-foreground"
                      : "border-transparent hover:bg-muted/70"
                  )}
                >
                  <div className="flex w-full items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="truncate text-xs font-medium">
                      {page.title || "Untitled"}
                    </span>
                  </div>
                  <span className="text-[10.5px] text-muted-foreground">
                    {page.blocks.length} blocks ·{" "}
                    {new Date(page.updatedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {/* Main Centered Notion Document Editor */}
      <main className="flex-1 overflow-y-auto bg-background p-5 sm:p-8">
        {activePage && (
          <div className="mx-auto max-w-3xl space-y-5">
            {/* Sticky Formatting Toolbar */}
            <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/95 px-3 py-2 shadow-sm backdrop-blur">
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant="ghost"
                  size="xs"
                  title="Heading 1"
                  onClick={() => applyToolbarCommand("h1")}
                >
                  <Heading1 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Heading 2"
                  onClick={() => applyToolbarCommand("h2")}
                >
                  <Heading2 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Heading 3"
                  onClick={() => applyToolbarCommand("h3")}
                >
                  <Heading3 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Body Text"
                  onClick={() => applyToolbarCommand("p")}
                >
                  <Type className="h-3.5 w-3.5" />
                </Button>

                <span className="mx-1 h-4 w-px bg-border" />

                <Button
                  variant="ghost"
                  size="xs"
                  title="Bold"
                  onClick={() => applyToolbarCommand("bold")}
                >
                  <Bold className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Italic"
                  onClick={() => applyToolbarCommand("italic")}
                >
                  <Italic className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Underline"
                  onClick={() => applyToolbarCommand("underline")}
                >
                  <Underline className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Strikethrough"
                  onClick={() => applyToolbarCommand("strike")}
                >
                  <Strikethrough className="h-3.5 w-3.5" />
                </Button>

                <span className="mx-1 h-4 w-px bg-border" />

                <Button
                  variant="ghost"
                  size="xs"
                  title="Transform to UPPERCASE"
                  onClick={() => applyToolbarCommand("uppercase")}
                  className="px-1.5 font-mono text-[10px]"
                >
                  UPPER
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Transform to lowercase"
                  onClick={() => applyToolbarCommand("lowercase")}
                  className="px-1.5 font-mono text-[10px]"
                >
                  lower
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Transform to Title Case"
                  onClick={() => applyToolbarCommand("titlecase")}
                  className="px-1.5 font-mono text-[10px]"
                >
                  Title
                </Button>

                <span className="mx-1 h-4 w-px bg-border" />

                <Button
                  variant="ghost"
                  size="xs"
                  title="Bullet List"
                  onClick={() => applyToolbarCommand("bullet")}
                >
                  <List className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Numbered List"
                  onClick={() => applyToolbarCommand("number")}
                >
                  <ListOrdered className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="To-Do Checkbox"
                  onClick={() => applyToolbarCommand("todo")}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Callout Quote"
                  onClick={() => applyToolbarCommand("quote")}
                >
                  <Quote className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  title="Insert Divider"
                  onClick={() => applyToolbarCommand("divider")}
                >
                  <Minus className="h-3.5 w-3.5" />
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="xs"
                  onClick={handleExportMarkdown}
                  title="Download page as Markdown (.md)"
                >
                  <Download className="h-3 w-3" />
                  <span>.md</span>
                </Button>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  <span>Saved</span>
                </div>
              </div>
            </div>

            {/* Page Title & Metadata */}
            <div className="space-y-1.5 border-b pb-4">
              <input
                type="text"
                value={activePage.title}
                onChange={(e) =>
                  updateActivePage(
                    (p) => ({ ...p, title: e.target.value }),
                    "Rename note"
                  )
                }
                placeholder="Untitled Study Page"
                className="w-full bg-transparent text-2xl font-bold tracking-tight text-foreground outline-none"
              />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {activePage.blocks.length} blocks · Auto-saved locally ·
                  Ctrl+Z / Ctrl+Y supported
                </span>
                {notes.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const rest = notes.filter((n) => n.id !== activePage.id);
                      onUpdateNotes(rest, "Delete note page");
                      if (rest[0]) onSelectNote(rest[0].id);
                    }}
                    className="inline-flex items-center gap-1 text-destructive hover:underline"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Delete page</span>
                  </button>
                )}
              </div>
            </div>

            {/* Block Canvas */}
            <div className="space-y-1.5">
              {activePage.blocks.map((blk, idx) => {
                if (blk.type === "divider") {
                  return (
                    <div
                      key={blk.id}
                      className="group flex items-center gap-2 py-2"
                    >
                      <hr className="flex-1 border-border" />
                      <button
                        type="button"
                        onClick={() =>
                          updateActivePage(
                            (p) => ({
                              ...p,
                              blocks: p.blocks.filter((b) => b.id !== blk.id),
                            }),
                            "Remove divider"
                          )
                        }
                        className="opacity-0 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3 text-muted-foreground" />
                      </button>
                    </div>
                  );
                }

                return (
                  <div
                    key={blk.id}
                    className={cn(
                      "group flex items-start gap-2 rounded-md px-2 py-1 focus-within:bg-muted/40",
                      blk.type === "quote" &&
                        "border-l-2 border-primary bg-muted/30 pl-3 italic"
                    )}
                  >
                    {blk.type === "bullet" && (
                      <span className="mt-1.5 text-muted-foreground">&bull;</span>
                    )}
                    {blk.type === "number" && (
                      <span className="mt-1 font-mono text-xs text-muted-foreground">
                        {idx + 1}.
                      </span>
                    )}
                    {blk.type === "todo" && (
                      <input
                        type="checkbox"
                        checked={Boolean(blk.checked)}
                        onChange={(e) =>
                          updateActivePage(
                            (p) => ({
                              ...p,
                              blocks: p.blocks.map((b) =>
                                b.id === blk.id
                                  ? { ...b, checked: e.target.checked }
                                  : b
                              ),
                            }),
                            "Toggle checklist item"
                          )
                        }
                        className="mt-1.5 rounded"
                      />
                    )}

                    <input
                      type="text"
                      value={blk.text}
                      onFocus={() => setFocusedBlockId(blk.id)}
                      onChange={(e) =>
                        updateActivePage((p) => ({
                          ...p,
                          blocks: p.blocks.map((b) =>
                            b.id === blk.id
                              ? { ...b, text: e.target.value }
                              : b
                          ),
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          appendBlock(blk.type === "todo" ? "todo" : "p");
                        } else if (
                          e.key === "Backspace" &&
                          !blk.text &&
                          activePage.blocks.length > 1
                        ) {
                          e.preventDefault();
                          updateActivePage(
                            (p) => ({
                              ...p,
                              blocks: p.blocks.filter((b) => b.id !== blk.id),
                            }),
                            "Remove empty block"
                          );
                        }
                      }}
                      placeholder={
                        language === "vi"
                          ? "Nhập nội dung ghi chú học tập..."
                          : "Type study notes..."
                      }
                      className={cn(
                        "w-full bg-transparent outline-none",
                        blk.type === "h1"
                          ? "text-xl font-bold"
                          : blk.type === "h2"
                          ? "text-base font-semibold"
                          : blk.type === "h3"
                          ? "text-sm font-semibold"
                          : "text-sm",
                        blk.bold && "font-bold",
                        blk.italic && "italic",
                        blk.underline && "underline",
                        (blk.strike || blk.checked) &&
                          "text-muted-foreground line-through"
                      )}
                    />

                    <button
                      type="button"
                      onClick={() =>
                        updateActivePage(
                          (p) => ({
                            ...p,
                            blocks: p.blocks.filter((b) => b.id !== blk.id),
                          }),
                          "Delete block"
                        )
                      }
                      className="mt-1 opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => appendBlock("p")}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>
                  {language === "vi" ? "Thêm đoạn văn" : "Add Paragraph"}
                </span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => appendBlock("todo")}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>
                  {language === "vi" ? "Thêm việc cần làm" : "Add To-Do"}
                </span>
              </Button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
