// Sits inside the settings content area (sidebar remains visible), not a modal.

import type { ImportPage, ImportPlan } from "@pikos/core";
import {
  choosePages,
  cleanTitle,
  counted,
  emojiAwareCompare,
  formatSchedule,
  isDone,
  isOpen,
  PRIORITY_COLORS,
  PRIORITY_LABELS,
} from "@pikos/core";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  EyeOff,
  FileText,
  FolderOpen,
  Inbox,
  type LucideIcon,
  Tag,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { NOTICE_TONES } from "@/shared/components/noticeTones";
import { SettingsCard, SettingsGroup, SettingsRow } from "@/shared/components/SettingsGroup";

import { ImportStepHeader } from "./ImportStepHeader";

function sortPagesCompletedLast(pages: ImportPage[]): ImportPage[] {
  return [...pages].sort((a, b) => {
    if (!isOpen(a) && isOpen(b)) return 1;
    if (isOpen(a) && !isOpen(b)) return -1;
    return emojiAwareCompare(a.title, b.title);
  });
}

interface ImportPreviewModalProps {
  plan: ImportPlan;
  /** Given the plan with only the pages to bring in. */
  onConfirm: (plan: ImportPlan) => void;
  onCancel: () => void;
}

export function ImportPreviewModal({ onCancel, onConfirm, plan }: ImportPreviewModalProps) {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [skipCompleted, setSkipCompleted] = useState(false);
  const [skipExisting, setSkipExisting] = useState(true);

  const sourceLabel =
    plan.source === "markdown"
      ? "Markdown / Obsidian"
      : plan.source === "csv_ticktick"
        ? "TickTick CSV"
        : plan.source === "csv_todoist"
          ? "Todoist CSV"
          : "CSV Import";

  const completedCount = plan.pages.filter((p) => !isOpen(p)).length;
  const existingCount = plan.pages.filter((p) => p.existingId !== undefined).length;
  const candidates = choosePages(plan, { skipCompleted: false, skipExisting }).pages;
  const skippableCompletedCount = candidates.filter((p) => !isOpen(p)).length;
  const scheduledCount = plan.pages.filter((p) => p.scheduledStart).length;
  const tagCount = new Set(plan.pages.flatMap((p) => p.tags)).size;
  const totalSkipped = plan.meta.skipped.reduce((sum, s) => sum + s.count, 0);

  const chosenPlan = choosePages(plan, { skipCompleted, skipExisting });
  const visiblePages = chosenPlan.pages;
  const importCount = visiblePages.length;

  const grouped = new Map<string | null, ImportPage[]>();
  for (const page of visiblePages) {
    const key = page.folderKey;
    const list = grouped.get(key);
    if (list) list.push(page);
    else grouped.set(key, [page]);
  }

  const visibleFolders = plan.folders
    .filter((f) => grouped.has(f.key))
    .sort((a, b) => emojiAwareCompare(a.name, b.name));

  const hasInboxPages = plan.pages.some((p) => p.folderKey === null);
  const hasStats = completedCount + scheduledCount + tagCount + totalSkipped > 0;
  const hasNotes =
    plan.warnings.length > 0 || totalSkipped > 0 || plan.meta.transformations.length > 0;

  function toggleFolder(key: string) {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ImportStepHeader onCancel={onCancel} title="Import preview" />

      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto flex w-full max-w-settings flex-col gap-6">
          <div className="flex flex-col gap-3 px-[calc(14px*var(--ui-text-scale,1))]">
            <p className="text-base text-foreground">
              {sourceLabel}: {counted(plan.pages.length, "page")} in{" "}
              {counted(plan.folders.length, "folder")}
              {hasInboxPages ? " + Inbox" : ""}
            </p>
            {hasStats && (
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {completedCount > 0 && <Stat icon={CheckCircle2}>{completedCount} completed</Stat>}
                {scheduledCount > 0 && <Stat icon={Calendar}>{scheduledCount} scheduled</Stat>}
                {tagCount > 0 && <Stat icon={Tag}>{counted(tagCount, "tag")}</Stat>}
                {totalSkipped > 0 && (
                  <Stat icon={EyeOff}>{counted(totalSkipped, "file")} skipped</Stat>
                )}
              </div>
            )}
          </div>

          {hasNotes && (
            <div className={cn("rounded-lg px-4 py-3", NOTICE_TONES.warning.className)}>
              <p className="mb-2 flex items-center gap-2 text-sm font-medium text-text-primary">
                <AlertTriangle className={cn("h-3.5 w-3.5", NOTICE_TONES.warning.iconClassName)} />
                Import notes
              </p>
              <ul className="max-h-48 space-y-1.5 overflow-y-auto pl-[1.375rem] text-sm text-muted-foreground">
                {plan.meta.skipped.map((s, i) => (
                  <li key={`skip-${i}`}>
                    {s.count} {s.reason} skipped
                  </li>
                ))}
                {plan.meta.transformations.map((t, i) => (
                  <li key={`transform-${i}`}>{t}</li>
                ))}
                {plan.warnings.map((w, i) => (
                  <li key={`warn-${i}`}>
                    {w.source && <span className="text-text-primary">{w.source}: </span>}
                    {w.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(existingCount > 0 || skippableCompletedCount > 0) && (
            <SettingsCard>
              {existingCount > 0 && (
                <SettingsRow
                  description="Turn this off to bring them in again as new pages"
                  htmlFor="import-skip-existing"
                  label={`Skip ${existingCount} already imported`}
                >
                  <Switch
                    checked={skipExisting}
                    id="import-skip-existing"
                    onCheckedChange={setSkipExisting}
                  />
                </SettingsRow>
              )}
              {skippableCompletedCount > 0 && (
                <SettingsRow
                  description={`${counted(candidates.length - skippableCompletedCount, "page")} would be left to import`}
                  htmlFor="import-skip-completed"
                  label={`Skip ${skippableCompletedCount} completed`}
                >
                  <Switch
                    checked={skipCompleted}
                    id="import-skip-completed"
                    onCheckedChange={setSkipCompleted}
                  />
                </SettingsRow>
              )}
            </SettingsCard>
          )}

          {importCount > 0 && (
            <SettingsGroup title="Pages">
              <SettingsCard>
                {grouped.has(null) && (
                  <FolderGroup
                    expanded={expandedFolders.has("__inbox__")}
                    folderName="Inbox"
                    icon={<Inbox className="h-3.5 w-3.5 shrink-0" />}
                    onToggle={() => toggleFolder("__inbox__")}
                    pages={sortPagesCompletedLast(grouped.get(null)!)}
                  />
                )}
                {visibleFolders.map((folder) => (
                  <FolderGroup
                    expanded={expandedFolders.has(folder.key)}
                    folderName={folder.name}
                    icon={<FolderOpen className="h-3.5 w-3.5 shrink-0" />}
                    key={folder.key}
                    onToggle={() => toggleFolder(folder.key)}
                    pages={sortPagesCompletedLast(grouped.get(folder.key) ?? [])}
                  />
                ))}
              </SettingsCard>
            </SettingsGroup>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-3 border-t border-border px-8 py-4">
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          disabled={importCount === 0}
          onClick={() => onConfirm(chosenPlan)}
          variant="primary"
        >
          Import {counted(importCount, "page")}
        </Button>
      </div>
    </div>
  );
}

function Stat({ children, icon: Icon }: { children: React.ReactNode; icon: LucideIcon }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
      <Icon className="h-3.5 w-3.5" /> {children}
    </span>
  );
}

function FolderGroup({
  expanded,
  folderName,
  icon,
  onToggle,
  pages,
}: {
  folderName: string;
  icon: React.ReactNode;
  pages: ImportPage[];
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="relative" data-settings-row>
      <button
        aria-expanded={expanded}
        className="flex min-h-[calc(40px*var(--ui-text-scale,1))] w-full items-center gap-2.5 rounded-lg px-[calc(14px*var(--ui-text-scale,1))] text-base transition-colors hover:bg-accent"
        onClick={onToggle}
      >
        {expanded ? (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        {icon}
        <span className="min-w-0 truncate font-medium">{folderName}</span>
        <span className="ml-auto text-sm text-muted-foreground tabular-nums">{pages.length}</span>
      </button>
      {expanded && (
        <div className="mr-[14px] mb-3 ml-[20px] border-l border-border pl-[17px]">
          {pages.map((page, i) => (
            <div
              className="flex min-w-0 items-center gap-2 py-1.5 text-sm"
              key={`${page.title}-${i}`}
            >
              {isDone(page) ? (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-status-done" />
              ) : (
                <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
              )}
              <span
                className={cn(
                  "min-w-0 truncate",
                  isDone(page) && "text-muted-foreground line-through"
                )}
              >
                {cleanTitle(page.title)}
              </span>
              {page.priority > 0 && (
                <span
                  className={cn("shrink-0 text-3xs font-medium", PRIORITY_COLORS[page.priority])}
                >
                  {PRIORITY_LABELS[page.priority]}
                </span>
              )}
              {page.scheduledStart && isOpen(page) && (
                <span className="shrink-0 text-3xs text-muted-foreground">
                  {formatSchedule(page.scheduledStart)}
                </span>
              )}
              {page.tags.length > 0 && (
                <span className="shrink-0 text-3xs text-muted-foreground">
                  {page.tags.map((t) => `#${t}`).join(", ")}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
