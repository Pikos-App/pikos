import { CircleCheck, Info, type LucideIcon, TriangleAlert } from "lucide-react";

export type NoticeTone = "done" | "error" | "info" | "warning";

/** Every state a notice reports draws one way, whether a full Notice, a banner or a one-line
 *  strip: a soft tint of its status colour, an icon in that colour and the text in ordinary ink,
 *  with no border. */
export const NOTICE_TONES: Record<
  NoticeTone,
  { className: string; icon: LucideIcon; iconClassName: string }
> = {
  done: {
    className: "bg-[color-mix(in_srgb,var(--status-done)_10%,transparent)]",
    icon: CircleCheck,
    iconClassName: "text-status-done",
  },
  error: {
    className: "bg-[color-mix(in_srgb,var(--status-overdue)_9%,transparent)]",
    icon: TriangleAlert,
    iconClassName: "text-status-overdue",
  },
  info: {
    className: "bg-[color-mix(in_srgb,var(--interactive-primary)_9%,transparent)]",
    icon: Info,
    iconClassName: "text-interactive-primary",
  },
  warning: {
    className: "bg-[color-mix(in_srgb,var(--status-due-soon)_11%,transparent)]",
    icon: TriangleAlert,
    iconClassName: "text-status-due-soon",
  },
};
