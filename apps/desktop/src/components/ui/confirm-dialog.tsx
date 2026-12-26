// Thin wrapper over AlertDialog with a `busy` state that keeps the dialog open while async work
// runs. It holds the Mac's alert layout, so a caller can't break it: one filled action, rightmost,
// with Cancel to its left and any other answers bordered at the far left.

import { type ReactNode, useRef } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

/** Cancel stays beside the action, and the other answers beside each other, when a footer too
 *  narrow for one row wraps. */
const FOOTER_GROUP_CLASS = "flex flex-col-reverse gap-2 sm:flex-row";

/** Widths that grow with interface text, so the buttons keep to one row at 200%. The wider one
 *  holds two answers, Cancel and the action at 100%. */
const WIDTH_CLASS = "data-[size=default]:sm:max-w-[calc(32rem*var(--ui-text-scale,1))]";
const WITH_ALTERNATIVES_WIDTH_CLASS =
  "data-[size=default]:sm:max-w-[calc(36rem*var(--ui-text-scale,1))]";

export interface ConfirmAction {
  label: string;
  onSelect: () => void;
  /** Teal takes Return on open. Red leaves Return on Cancel, since a delete pressed without
   *  reading is the one answer that loses something. */
  tone?: "primary" | "destructive";
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  /** The one filled button, and the likeliest answer. */
  action: ConfirmAction;
  /** Further answers, always bordered, grouped at the far left. */
  alternatives?: { label: string; onSelect: () => void }[];
  cancelLabel?: string;
  /** When true, dialog stays open and buttons are disabled while async work runs. */
  busy?: boolean;
  /** Where focus goes on close. Unhandled, it returns to whatever held it as the dialog opened. */
  onCloseAutoFocus?: (event: Event) => void;
}

export function ConfirmDialog({
  action,
  alternatives = [],
  busy = false,
  cancelLabel = "Cancel",
  description,
  onCloseAutoFocus,
  onOpenChange,
  open,
  title,
}: ConfirmDialogProps) {
  const actionRef = useRef<HTMLButtonElement>(null);
  const tone = action.tone ?? "primary";
  const returnConfirms = tone === "primary";

  return (
    <AlertDialog
      onOpenChange={(o) => {
        if (busy) return;
        onOpenChange(o);
      }}
      open={open}
    >
      <AlertDialogContent
        className={alternatives.length > 0 ? WITH_ALTERNATIVES_WIDTH_CLASS : WIDTH_CLASS}
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(e) => {
          if (!returnConfirms) return;

          e.preventDefault();
          actionRef.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="sm:flex-wrap">
          {alternatives.length > 0 ? (
            <div className={cn(FOOTER_GROUP_CLASS, "sm:mr-auto")}>
              {alternatives.map((alternative) => (
                <AlertDialogAction
                  disabled={busy}
                  key={alternative.label}
                  onClick={(e) => {
                    e.preventDefault();
                    if (busy) return;
                    alternative.onSelect();
                  }}
                >
                  {alternative.label}
                </AlertDialogAction>
              ))}
            </div>
          ) : null}
          <div className={cn(FOOTER_GROUP_CLASS, "sm:ml-auto")}>
            <AlertDialogCancel disabled={busy}>{cancelLabel}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                // preventDefault stops Radix's auto-close so the dialog stays
                // open while async work runs. Caller is responsible for closing.
                e.preventDefault();
                if (busy) return;
                action.onSelect();
              }}
              ref={actionRef}
              variant={tone}
            >
              {action.label}
            </AlertDialogAction>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
