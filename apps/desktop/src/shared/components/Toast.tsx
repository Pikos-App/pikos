import { AnimatePresence, motion } from "framer-motion";
import type { FocusEvent } from "react";
import { useEffect, useRef, useState } from "react";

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
  const [progress, setProgress] = useState(1);
  const stateRef = useRef({
    dismissed: false,
    focused: false,
    hovering: false,
    raf: null as number | null,
    remaining: duration,
    startTime: null as number | null,
  });

  const callbacksRef = useRef({ action: item.action, onDismiss });
  useEffect(() => {
    callbacksRef.current = { action: item.action, onDismiss };
  });

  useEffect(() => {
    const s = stateRef.current;

    function tick(now: number) {
      if (s.dismissed) return;

      const isHeld = s.hovering || s.focused;
      if (isHeld) {
        s.startTime = null;
        s.raf = requestAnimationFrame(tick);
        return;
      }

      if (s.startTime === null) s.startTime = now;
      const elapsed = now - s.startTime;
      const left = s.remaining - elapsed;

      if (left <= 0) {
        setProgress(0);
        s.dismissed = true;
        callbacksRef.current.onDismiss(item.id);
        return;
      }

      setProgress(left / duration);
      s.raf = requestAnimationFrame(tick);
    }

    s.raf = requestAnimationFrame(tick);
    return () => {
      if (s.raf !== null) cancelAnimationFrame(s.raf);
    };
  }, []);

  function hold() {
    const s = stateRef.current;
    s.remaining = duration;
    s.startTime = null;
    setProgress(1);
  }

  function handleMouseEnter() {
    stateRef.current.hovering = true;
    hold();
  }

  function handleMouseLeave() {
    stateRef.current.hovering = false;
    stateRef.current.startTime = null;
  }

  function handleFocus() {
    stateRef.current.focused = true;
    hold();
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const isFocusStayingInside = event.currentTarget.contains(event.relatedTarget);
    if (isFocusStayingInside) return;

    stateRef.current.focused = false;
    stateRef.current.startTime = null;
  }

  function handleAction() {
    const s = stateRef.current;
    if (s.dismissed) return;
    s.dismissed = true;
    if (s.raf !== null) cancelAnimationFrame(s.raf);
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
      onFocus={handleFocus}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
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
        <div
          className="h-full bg-primary/50 transition-none"
          style={{ width: `${progress * 100}%` }}
        />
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
