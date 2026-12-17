import type { WorkspaceUsageStats, WorkspaceWeekActivity } from "@pikos/core";
import {
  BarChart3,
  BellRing,
  BookOpen,
  Calendar,
  CalendarSync,
  CheckCircle2,
  Clock,
  FileText,
  Flag,
  FolderOpen,
  Hash,
  Layers,
  Repeat,
  Timer,
} from "lucide-react";

import { RAISED_CLASS } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SettingsCard } from "@/shared/components/SettingsGroup";
import { useNow } from "@/shared/hooks/useNow";

import { weekLabel } from "../utils/weekLabel";
import { FocusSummary } from "./FocusSummary";

export type UsageStatsData = WorkspaceUsageStats;

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toString();
}

function formatMinutes(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function daysSince(dateStr: string, now: Date): number {
  const d = new Date(dateStr);
  return Math.floor((now.getTime() - d.getTime()) / 86_400_000);
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function Stat({
  icon: Icon,
  label,
  sub,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  sub?: string | undefined;
}) {
  return (
    <div
      aria-label={label}
      className="px-[calc(14px*var(--ui-text-scale,1))] py-[8px]"
      role="group"
    >
      <p className="flex items-center gap-[6px] text-sm text-text-secondary">
        <Icon className="size-3.5 text-text-tertiary" />
        {label}
      </p>
      <p className="type-title mt-[2px] tabular-nums">{value}</p>
      {sub && <p className="text-sm text-text-tertiary">{sub}</p>}
    </div>
  );
}

/** A card's own heading, as the stats' labels are: 12pt secondary with a tertiary icon. */
function CardLabel({ children, icon: Icon }: { children: string; icon: React.ElementType }) {
  return (
    <p className="flex items-center gap-[6px] text-sm text-text-secondary">
      <Icon className="size-3.5 text-text-tertiary" />
      {children}
    </p>
  );
}

function ActivityChart({ weeks }: { weeks: WorkspaceWeekActivity[] }) {
  const maxVal = Math.max(1, ...weeks.map((w) => Math.max(w.created, w.edited, w.completed)));

  return (
    <div className="space-y-2">
      <div className="flex items-end gap-1" style={{ height: 64 }}>
        {weeks.map((w, i) => {
          const label = weekLabel(weeks, i);
          const createdH = (w.created / maxVal) * 56;
          const editedH = (w.edited / maxVal) * 56;
          const completedH = (w.completed / maxVal) * 56;
          return (
            <div
              className="group relative flex flex-1 items-end justify-center gap-px"
              key={w.week}
            >
              <div
                className="w-full max-w-[7px] rounded-t-sm bg-blue-500/60 transition-colors group-hover:bg-blue-500"
                style={{ height: Math.max(createdH, w.created > 0 ? 2 : 0) }}
                title={`${label}: ${w.created} created`}
              />
              <div
                className="w-full max-w-[7px] rounded-t-sm bg-violet-500/60 transition-colors group-hover:bg-violet-500"
                style={{ height: Math.max(editedH, w.edited > 0 ? 2 : 0) }}
                title={`${label}: ${w.edited} edited`}
              />
              <div
                className="w-full max-w-[7px] rounded-t-sm bg-emerald-500/60 transition-colors group-hover:bg-emerald-500"
                style={{ height: Math.max(completedH, w.completed > 0 ? 2 : 0) }}
                title={`${label}: ${w.completed} completed`}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-sm text-text-tertiary">
        <span>{weekLabel(weeks, 0)}</span>
        <span>{weekLabel(weeks, weeks.length - 1)}</span>
      </div>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <div className="h-2 w-2 rounded-full bg-blue-500/60" />
          <span className="text-sm text-text-secondary">Created</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-2 w-2 rounded-full bg-violet-500/60" />
          <span className="text-sm text-text-secondary">Edited</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-2 w-2 rounded-full bg-emerald-500/60" />
          <span className="text-sm text-text-secondary">Completed</span>
        </div>
      </div>
    </div>
  );
}

function FeatureBadge({
  active,
  icon: Icon,
  label,
}: {
  active: boolean;
  icon: React.ElementType;
  label: string;
}) {
  return (
    // Colour is the only visual carrier of on/off, so the state is spelled out
    // for anyone who can't read it — screen readers included.
    <div
      aria-label={`${label}: ${active ? "in use" : "not used"}`}
      className={cn(
        "inline-flex h-[calc(24px*var(--ui-text-scale,1))] items-center gap-[5px] rounded-md px-[8px] text-sm",
        active ? cn(RAISED_CLASS, "text-foreground") : "text-text-tertiary"
      )}
      role="group"
    >
      <Icon className={cn("size-3.5", active && "text-interactive-primary")} />
      {label}
    </div>
  );
}

export function UsageStats({
  notificationsEnabled,
  stats,
}: {
  notificationsEnabled: boolean;
  stats: UsageStatsData | null;
}) {
  const now = useNow();

  if (!stats) return null;

  const memberDays = stats.first_page_date ? daysSince(stats.first_page_date, now) : 0;

  return (
    <>
      <SettingsCard>
        <div className="grid grid-cols-3 py-[4px]">
          <Stat icon={FileText} label="Pages" value={formatNumber(stats.total_pages)} />
          <Stat icon={BookOpen} label="Words" value={formatNumber(stats.total_words)} />
          <Stat icon={CheckCircle2} label="Completed" value={formatNumber(stats.total_completed)} />
          <Stat icon={FolderOpen} label="Folders" value={formatNumber(stats.total_folders)} />
          <Stat icon={Calendar} label="Scheduled" value={formatNumber(stats.total_schedules)} />
          <Stat
            icon={Timer}
            label="Focus time"
            sub={
              stats.total_focus_sessions > 0 ? `${stats.total_focus_sessions} sessions` : undefined
            }
            value={formatMinutes(stats.total_focus_minutes)}
          />
        </div>
        {stats.first_page_date && (
          <p className="flex items-center gap-[6px] px-[calc(14px*var(--ui-text-scale,1))] pt-[6px] pb-[10px] text-sm text-text-secondary">
            <Clock className="size-3.5 text-text-tertiary" />
            <span>
              Oldest page:{" "}
              <span className="font-medium text-foreground">
                {formatDate(stats.first_page_date)}
              </span>
              {memberDays > 0 && <span className="ml-1">({memberDays} days ago)</span>}
            </span>
          </p>
        )}
      </SettingsCard>

      {stats.weekly_activity.length > 0 && (
        <SettingsCard className="px-[calc(14px*var(--ui-text-scale,1))] pt-[10px] pb-[12px]">
          <div className="mb-[10px]">
            <CardLabel icon={BarChart3}>Last 12 weeks</CardLabel>
          </div>
          <ActivityChart weeks={stats.weekly_activity} />
        </SettingsCard>
      )}

      <FocusSummary stats={stats} />

      <SettingsCard className="px-[calc(14px*var(--ui-text-scale,1))] pt-[10px] pb-[12px]">
        <CardLabel icon={Layers}>Features used</CardLabel>
        <div className="mt-[10px] flex flex-wrap gap-[6px]">
          <FeatureBadge active={stats.total_words > 0} icon={BookOpen} label="Notes" />
          <FeatureBadge active={stats.total_completed > 0} icon={CheckCircle2} label="Tasks" />
          <FeatureBadge active={stats.has_schedules} icon={Calendar} label="Scheduling" />
          <FeatureBadge active={stats.has_priorities} icon={Flag} label="Priorities" />
          <FeatureBadge active={stats.has_tags} icon={Hash} label="Tags" />
          <FeatureBadge active={stats.has_recurring} icon={Repeat} label="Recurring" />
          <FeatureBadge
            active={notificationsEnabled && (stats.has_schedules || stats.has_reminders)}
            icon={BellRing}
            label="Notifications"
          />
          <FeatureBadge active={stats.has_focus_sessions} icon={Timer} label="Focus" />
          <FeatureBadge
            active={stats.has_calendar_sync}
            icon={CalendarSync}
            label="Calendar sync"
          />
        </div>
      </SettingsCard>
    </>
  );
}
