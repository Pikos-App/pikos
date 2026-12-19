import { AnimatePresence, motion } from "framer-motion";
import type { FocusEvent } from "react";
import { useEffect, useRef } from "react";

import { type Countdown, startCountdown } from "@/shared/motion/countdown";

import { FLOATING_CLASS } from "./floatingPanel";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  label: string;
  duration?: number;
  action?: ToastAction;
}

interface ToastProps {
  items: ToastItem[];
  duration?: number;
  onDismiss: (id: string) => void;
}

function SingleToast({
  duration: defaultDuration = 5000,
  item,
  onDismiss,
}: {
  item: ToastItem;
  duration: number;
  onDismiss: (id: string) => void;
}) {
  const duration = item.duration ?? defaultDuration;
  const barRef = useRef<HTMLDivElement>(null);
  const countdownRef = useRef<Countdown | null>(null);
  const heldRef = useRef({ focused: false, hovering: false });

  const callbacksRef = useRef({ onDismiss });
  useEffect(() => {
    callbacksRef.current = { onDismiss };
  });

  function countDown() {
    const bar = barRef.current;
    if (!bar) return;

    countdownRef.current = startCountdown(bar, duration, () => {
      countdownRef.current = null;
      callbacksRef.current.onDismiss(item.id);
    });
  }

  useEffect(() => {
    countDown();
    return () => countdownRef.current?.stop();
  }, []);

  // A toast replaced under its id keeps its place and counts down again from full. One whose
  // countdown has ended can come back as it fades out, as a page deleted again just after Undo.
  const shownItemRef = useRef(item);
  useEffect(() => {
    const isReplaced = shownItemRef.current !== item;
    shownItemRef.current = item;
    if (!isReplaced) return;

    if (countdownRef.current) countdownRef.current.restart();
    else countDown();
  }, [item]);

  function hold(reason: keyof typeof heldRef.current) {
    heldRef.current[reason] = true;
    countdownRef.current?.hold();
  }

  function release(reason: keyof typeof heldRef.current) {
    heldRef.current[reason] = false;
    const isStillHeld = heldRef.current.focused || heldRef.current.hovering;
    if (!isStillHeld) countdownRef.current?.release();
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const isFocusStayingInside = event.currentTarget.contains(event.relatedTarget);
    if (isFocusStayingInside) return;

    release("focused");
  }

  function handleAction() {
    const countdown = countdownRef.current;
    if (!countdown) return;

    countdownRef.current = null;
    countdown.stop();
    item.action?.onClick();
  }

  const action = item.action;

  return (
    <motion.div
      animate={{ opacity: 1, y: 0 }}
      aria-label={item.label}
      className={`relative flex w-[calc(20rem*var(--ui-text-scale,1))] items-center gap-3 overflow-hidden px-3 py-2.5 ${FLOATING_CLASS}`}
      exit={{ opacity: 0, y: 8 }}
      initial={{ opacity: 0, y: 8 }}
      onBlur={handleBlur}
      onFocus={() => hold("focused")}
      onMouseEnter={() => hold("hovering")}
      onMouseLeave={() => release("hovering")}
      role={action ? "alert" : "status"}
      transition={{ duration: 0.18 }}
    >
      <span className="min-w-0 flex-1 text-sm break-words text-foreground">{item.label}</span>
      {action && (
        <button
          aria-label={action.label}
          className="shrink-0 text-xs font-medium text-action"
          onClick={handleAction}
        >
          {action.label}
        </button>
      )}
      <div className="absolute bottom-0 left-0 h-[2px] w-full bg-primary/20">
        <div className="h-full origin-left bg-primary/50" data-toast-countdown ref={barRef} />
      </div>
    </motion.div>
  );
}

export function Toast({ duration = 5000, items, onDismiss }: ToastProps) {
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2">
      <AnimatePresence mode="popLayout">
        {items.map((item) => (
          <div className="pointer-events-auto" key={item.id}>
            <SingleToast duration={duration} item={item} onDismiss={onDismiss} />
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}
