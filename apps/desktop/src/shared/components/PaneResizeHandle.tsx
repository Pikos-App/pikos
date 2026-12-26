interface PaneResizeHandleProps {
  /** What it resizes, read aloud: "Resize sidebar". */
  label: string;
  onResizeStart: (e: React.MouseEvent) => void;
}

/** The grip on a pane's trailing edge. At rest it draws nothing, since the pane's own border is the
 *  divider and a second line beside it doubled its weight; hovered or dragged it shows a 3pt bar. */
export function PaneResizeHandle({ label, onResizeStart }: PaneResizeHandleProps) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- pointer-only resize, kbd control deferred to the post-launch a11y backlog
    <div
      aria-label={label}
      aria-orientation="vertical"
      className="absolute top-0 right-0 h-full w-px cursor-col-resize transition-[background-color] hover:w-[3px] hover:bg-border/40 data-[dragging]:w-[3px] data-[dragging]:bg-border/60"
      onMouseDown={onResizeStart}
      role="separator"
    />
  );
}
