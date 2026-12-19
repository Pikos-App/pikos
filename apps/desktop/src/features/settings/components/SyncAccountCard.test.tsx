import type { AccountWithCalendars, SyncCalendar } from "@pikos/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STILL_GOING_AFTER_MS } from "@/shared/hooks/useStillGoing";

import { SyncAccountCard } from "./SyncAccountCard";

afterEach(cleanup);

function cal(over: Partial<SyncCalendar> = {}): SyncCalendar {
  return {
    accountId: "a1",
    calendarId: "personal-cal",
    color: "#A8CDB4",
    detachedPages: 0,
    displayName: "Personal",
    enabled: true,
    folderId: "f1",
    id: "c1",
    lastSyncedAt: null,
    ...over,
  };
}

function account(
  calendars: SyncCalendar[],
  over: Partial<AccountWithCalendars> = {}
): AccountWithCalendars {
  return {
    authKind: "basic",
    calendars,
    createdAt: "2026-06-19T00:00:00Z",
    displayName: "me@example.com",
    id: "a1",
    provider: "caldav",
    reconnectNeeded: false,
    ...over,
  };
}

function render_(over?: Partial<Parameters<typeof SyncAccountCard>[0]>) {
  return render(
    <SyncAccountCard
      account={account([cal()])}
      busy={false}
      onDisconnect={() => Promise.resolve()}
      onRecolorCalendar={vi.fn()}
      onReconnect={() => Promise.resolve()}
      onReconnectGoogle={() => Promise.resolve()}
      onRefresh={vi.fn()}
      onResync={vi.fn()}
      onToggleCalendar={vi.fn()}
      results={{}}
      {...over}
    />
  );
}

describe("SyncAccountCard", () => {
  it("shows Connected by default and lists the account's calendars", () => {
    render_();
    expect(screen.getByText("me@example.com")).toBeInTheDocument();
    expect(screen.getByText("CalDAV · Connected")).toBeInTheDocument();
    expect(screen.getByText("Personal")).toBeInTheDocument();
  });

  it("says when its most recently synced calendar that's on last synced", () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    render_({
      account: account([
        cal({ lastSyncedAt: minutesAgo(30) }),
        cal({ displayName: "Work", id: "c2", lastSyncedAt: minutesAgo(5) }),
        cal({ displayName: "Old", enabled: false, id: "c3", lastSyncedAt: minutesAgo(1) }),
      ]),
    });
    expect(screen.getByText("CalDAV · Synced 5 minutes ago")).toBeInTheDocument();
  });

  it("shows Reconnect needed when a calendar's last resync failed auth", () => {
    render_({ results: { c1: "reconnectNeeded" } });
    expect(screen.getByText(/CalDAV · Reconnect needed/)).toBeInTheDocument();
    expect(screen.queryByText("CalDAV · Connected")).not.toBeInTheDocument();
  });

  // qa: SYNC-08:4
  it("shows Reconnect needed from the stored flag, with no resync result in hand", () => {
    render_({ account: account([cal()], { reconnectNeeded: true }) });
    expect(screen.getByText(/Reconnect needed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconnect…" })).toBeInTheDocument();
  });

  it("opens the reconnect dialog from the status link", () => {
    render_({ account: account([cal()], { reconnectNeeded: true }) });
    fireEvent.click(screen.getByRole("button", { name: "Reconnect…" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Reconnect me@example.com");
  });

  it("spins a syncing indicator while the account is busy", () => {
    render_({ busy: true });
    expect(screen.getByText("CalDAV · Syncing…")).toBeInTheDocument();
    expect(screen.queryByText("CalDAV · Connected")).not.toBeInTheDocument();
  });

  // qa: SYNC-40
  it("says the account is still syncing once a sync runs past a few seconds", async () => {
    vi.useFakeTimers();
    try {
      render_({ busy: true });
      await act(() => vi.advanceTimersByTime(STILL_GOING_AFTER_MS));
      expect(screen.getByText("CalDAV · Still syncing…")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // qa: SYNC-09:5
  it("offers a full refresh alongside the incremental resync, and asks before running it", async () => {
    const onRefresh = vi.fn();
    const onResync = vi.fn();
    render_({ onRefresh, onResync });

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Account actions for me@example.com" }),
      { button: 0, ctrlKey: false }
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Refresh from calendar…" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Pikos reads every event from the calendar again.");
    expect(onRefresh).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    expect(onRefresh).toHaveBeenCalledOnce();
    expect(onResync).not.toHaveBeenCalled();
  });

  it("gives each account action one line, with no explanation under it", async () => {
    render_();

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Account actions for me@example.com" }),
      { button: 0, ctrlKey: false }
    );

    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Sync now",
      "Refresh from calendar…",
      "Reconnect…",
      "Disconnect",
    ]);
  });

  // qa: SYNC-10:4
  it("asks before disconnecting, naming the account, and disconnects only on confirm", async () => {
    const onDisconnect = vi.fn(() => Promise.resolve());
    render_({ onDisconnect });

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Account actions for me@example.com" }),
      { button: 0, ctrlKey: false }
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Disconnect" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Disconnect me@example.com?");
    expect(onDisconnect).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(onDisconnect).toHaveBeenCalledOnce();
  });

  it("handles an account with no discovered calendars", () => {
    render_({ account: account([]) });
    expect(screen.getByText("No calendars found")).toBeInTheDocument();
    expect(screen.queryByText(/Every calendar here is off/)).not.toBeInTheDocument();
  });

  // qa: SYNC-35:2
  it("says every calendar is off and how to turn one on, with no dot beside an off switch", () => {
    render_({
      account: account([
        cal({ enabled: false }),
        cal({ displayName: "Work", enabled: false, id: "c2" }),
      ]),
    });
    expect(
      screen.getByText("Every calendar here is off. Turn one on to bring its events into Pikos.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Personal: Off" })).not.toBeInTheDocument();
  });

  // qa: SYNC-35:2
  it("drops the off hint once a calendar is on, and names the on calendar's dot", () => {
    render_({ account: account([cal(), cal({ displayName: "Work", enabled: false, id: "c2" })]) });
    expect(screen.queryByText(/Every calendar here is off/)).not.toBeInTheDocument();
    expect(screen.getByTitle("Personal: Not synced yet")).toBeInTheDocument();
  });
});
