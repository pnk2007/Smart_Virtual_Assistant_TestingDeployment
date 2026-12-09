import React, { useMemo, useState } from "react";
import {
  Bold,
  CheckSquare,
  FileText,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Search,
  Strikethrough,
  Trash2,
  Underline,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { NoteBlock, NotePage } from "@/types";

interface NotesWorkspaceProps {
  notes: NotePage[];
  activeNoteId: string;
  onSelectNote: (id: string) => void;
  onUpdateNotes: (nextNotes: NotePage[], actionLabel?: string) => void;
}

export const NotesWorkspace: React.FC<NotesWorkspaceProps> = ({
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
      cmd === "p" ||
      cmd === "bullet" ||
      cmd === "number" ||
      cmd === "todo" ||
      cmd === "quote"
    ) {
      if (targetId) {
        updateActivePage((p) => ({
          ...p,
          blocks: p.blocks.map((b) =>
            b.id === targetId ? { ...b, type: cmd as NoteBlock["type"] } : b
          ),
        }));
      }
      return;
    }

    if (cmd === "divider") {
      const newBlk: NoteBlock = {
        id: `NB_${Date.now()}`,
        type: "divider",
        text: "",
      };
      updateActivePage((p) => ({ ...p, blocks: [...p.blocks, newBlk] }));
      return;
    }

    if (
      targetId &&
      (cmd === "bold" ||
        cmd === "italic" ||
        cmd === "underline" ||
        cmd === "strike")
    ) {
      updateActivePage((p) => ({
        ...p,
        blocks: p.blocks.map((b) =>
          b.id === targetId ? { ...b, [cmd]: !b[cmd] } : b
        ),
      }));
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

  return (
    <div className="flex min-h-[calc(100vh-3rem)] w-full">
      {/* Left Pages Sidebar */}
      <aside
        style={{ backgroundColor: "var(--sidebar-surface)" }}
        className="flex w-72 shrink-0 flex-col gap-3 border-r p-4"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Study Notes
          </span>
          <Button
            size="xs"
            onClick={() => {
              const newPage: NotePage = {
                id: `NOTE_${Date.now()}`,
                title: "Untitled Study Page",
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
            <span>New Page</span>
          </Button>
        </div>

        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search pages..."
            className="w-full rounded-md border bg-card py-1.5 pl-8 pr-2.5 text-xs outline-none focus:ring-1 focus:ring-ring"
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
                  "flex w-full flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                  active
                    ? "border-border bg-card shadow-sm"
                    : "border-transparent hover:bg-accent/60"
                )}
              >
                <span className="flex w-full items-center gap-1.5 truncate text-xs font-semibold">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="truncate">
                    {page.title || "Untitled Page"}
                  </span>
                </span>
                <span className="text-[10.5px] text-muted-foreground">
                  {page.blocks.length} blocks
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main Rich Document Editor */}
      <main className="flex-1 overflow-y-auto bg-background px-6 py-7 sm:px-12">
        {activePage && (
          <div className="mx-auto flex max-w-3xl flex-col gap-5">
            {/* Sticky Formatting Toolbar */}
            <div className="sticky top-2 z-10 flex flex-wrap items-center gap-1 rounded-xl border bg-card/90 p-1.5 shadow-sm backdrop-blur">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("h1")}
              >
                <Heading1 className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("h2")}
              >
                <Heading2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("p")}
              >
                Text
              </Button>
              <span className="mx-1 h-4 w-px bg-border" />
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("bold")}
              >
                <Bold className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("italic")}
              >
                <Italic className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("underline")}
              >
                <Underline className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("strike")}
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </Button>
              <span className="mx-1 h-4 w-px bg-border" />
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("bullet")}
              >
                <List className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("number")}
              >
                <ListOrdered className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("todo")}
              >
                <CheckSquare className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("quote")}
              >
                <Quote className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => applyToolbarCommand("divider")}
              >
                <Minus className="h-3.5 w-3.5" />
              </Button>

              <div className="ml-auto flex items-center gap-1.5 pr-2 font-mono text-[11px] text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>Saved</span>
              </div>
            </div>

            {/* Page Header */}
            <div className="border-b pb-3">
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
              <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                <span>{activePage.blocks.length} blocks · Auto-synced</span>
                {notes.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const rem = notes.filter((n) => n.id !== activePage.id);
                      onUpdateNotes(rem, "Delete note page");
                      onSelectNote(rem[0].id);
                    }}
                    className="inline-flex items-center gap-1 text-destructive hover:underline"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Delete Page</span>
                  </button>
                )}
              </div>
            </div>

            {/* Blocks */}
            <div className="space-y-2">
              {activePage.blocks.map((blk, idx) => {
                if (blk.type === "divider") {
                  return (
                    <div
                      key={blk.id}
                      className="group flex items-center gap-2 py-2"
                    >
                      <div className="h-px flex-1 bg-border" />
                      <button
                        type="button"
                        onClick={() =>
                          updateActivePage((p) => ({
                            ...p,
                            blocks: p.blocks.filter((b) => b.id !== blk.id),
                          }))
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
                          updateActivePage((p) => ({
                            ...p,
                            blocks: p.blocks.map((b) =>
                              b.id === blk.id
                                ? { ...b, checked: e.target.checked }
                                : b
                            ),
                          }))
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
                        }
                      }}
                      placeholder="Type study notes..."
                      className={cn(
                        "w-full bg-transparent outline-none",
                        blk.type === "h1"
                          ? "text-xl font-bold"
                          : blk.type === "h2"
                          ? "text-base font-semibold"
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
                        updateActivePage((p) => ({
                          ...p,
                          blocks: p.blocks.filter((b) => b.id !== blk.id),
                        }))
                      }
                      className="mt-1 opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => appendBlock("p")}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Paragraph</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => appendBlock("todo")}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>Add To-Do</span>
              </Button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
