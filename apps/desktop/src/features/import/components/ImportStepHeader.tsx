import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useWindowButtonsOverlay } from "@/shared/hooks/useWindowButtonsOverlay";

interface ImportStepHeaderProps {
  onCancel: () => void;
  title: string;
}

/** An import step's title. It takes the window's top row, clear of Close at the row's end, so on
 *  the Mac it drags the window as that row does. */
export function ImportStepHeader({ onCancel, title }: ImportStepHeaderProps) {
  const dragRegion = useWindowButtonsOverlay() || undefined;

  return (
    <div
      className="flex min-h-[52px] shrink-0 items-center gap-3 border-b border-border py-2 pr-14 pl-8"
      data-tauri-drag-region={dragRegion}
    >
      <Button aria-label="Cancel import" autoFocus onClick={onCancel} size="icon" variant="ghost">
        <ArrowLeft size={16} />
      </Button>
      <h2 className="min-w-0 truncate text-lg font-semibold" data-tauri-drag-region={dragRegion}>
        {title}
      </h2>
    </div>
  );
}
