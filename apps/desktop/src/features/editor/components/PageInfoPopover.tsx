import { formatClockTime, type Page } from "@pikos/core";
import { type PageStats, pageStats } from "@pikos/editor-schema/long-page";
import type { Editor } from "@tiptap/react";
import { format, formatDistanceToNow, getHours, getMinutes } from "date-fns";
import { Info } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { useIdleWordCount } from "../hooks/useIdleWordCount";
import { readingTime } from "../utils/readingTime";

interface PageInfoPopoverProps {
  editor: Editor;
  page: Page;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  const time = formatClockTime(getHours(date), getMinutes(date));

  return `${format(date, "MMM d, yyyy")} at ${time}`;
}

function relativeDate(iso: string): string {
  return formatDistanceToNow(new Date(iso), { addSuffix: true });
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

export function PageInfoPopover({ editor, page }: PageInfoPopoverProps) {
  const words = useIdleWordCount(editor);
  const [stats, setStats] = useState<PageStats | null>(null);

  function handleOpenChange(isOpen: boolean): void {
    setStats(isOpen ? pageStats(editor.state.doc) : null);
  }

  return (
    <Popover onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button aria-label="Page info" className="gap-1.5 px-2 text-xs font-normal" variant="ghost">
          <Info className="size-3.5" />
          <span>
            {words.toLocaleString()} word{words !== 1 ? "s" : ""}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3" side="top" sideOffset={4}>
        <div className="space-y-3">
          {stats && (
            <div className="space-y-1.5 text-xs">
              <InfoRow label="Words" value={stats.words.toLocaleString()} />
              <InfoRow label="Characters" value={stats.chars.toLocaleString()} />
              <InfoRow label="Paragraphs" value={stats.paragraphs.toLocaleString()} />
              <InfoRow label="Reading time" value={readingTime(stats.words)} />
            </div>
          )}

          <div className="border-t border-border" />

          <div className="space-y-1.5 text-xs">
            <InfoRow label="Created" value={relativeDate(page.createdAt)} />
            <div className="text-right text-3xs text-muted-foreground">
              {formatDate(page.createdAt)}
            </div>

            <InfoRow label="Updated" value={relativeDate(page.updatedAt)} />
            <div className="text-right text-3xs text-muted-foreground">
              {formatDate(page.updatedAt)}
            </div>

            {page.completedAt && (
              <>
                <InfoRow label="Completed" value={relativeDate(page.completedAt)} />
                <div className="text-right text-3xs text-muted-foreground">
                  {formatDate(page.completedAt)}
                </div>
              </>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
