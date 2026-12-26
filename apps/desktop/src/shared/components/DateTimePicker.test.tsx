import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { AppSettingsProvider } from "@/shared/context/AppSettingsContext";

import { DateTimePicker } from "./DateTimePicker";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function openPickerOn(now: string, value: string | null = null) {
  vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
  const onChange = vi.fn();
  render(
    <AppSettingsProvider>
      <TooltipProvider>
        <DateTimePicker onChange={onChange} value={value} />
      </TooltipProvider>
    </AppSettingsProvider>
  );

  fireEvent.click(screen.getByRole("button", { name: /^(Set schedule|Scheduled: )/ }));

  return onChange;
}

function pickOn(label: string, now: string, value: string | null = null) {
  const onChange = openPickerOn(now, value);
  fireEvent.click(screen.getByRole("button", { name: label }));

  return onChange;
}

function pickNextWeekOn(now: string, value: string | null = null) {
  return pickOn("Next week", now, value);
}

function typeOn(text: string, now: string, value: string | null = null) {
  const onChange = openPickerOn(now, value);
  const field = screen.getByRole("textbox", { name: "Type a date" });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });

  return onChange;
}

describe("DateTimePicker Next week", () => {
  it("picks the Monday after when today is a Monday", () => {
    expect(pickNextWeekOn("2026-10-19T09:00:00")).toHaveBeenCalledWith("2026-10-26");
  });

  // qa: SCHED-06:2
  it("on a Monday picks the Monday after and keeps the time already set", () => {
    expect(pickNextWeekOn("2026-10-19T09:00:00", "2026-10-19T15:00:00")).toHaveBeenCalledWith(
      "2026-10-26T15:00:00"
    );
  });

  it("picks the next day when today is a Sunday", () => {
    expect(pickNextWeekOn("2026-10-18T09:00:00")).toHaveBeenCalledWith("2026-10-19");
  });
});

describe("DateTimePicker This weekend", () => {
  it("picks the coming Saturday on a weekday", () => {
    expect(pickOn("This weekend", "2026-11-25T09:00:00")).toHaveBeenCalledWith("2026-11-28");
  });

  it("picks today once the weekend has begun", () => {
    expect(pickOn("This weekend", "2026-11-29T09:00:00")).toHaveBeenCalledWith("2026-11-29");
  });
});

describe("DateTimePicker typed date", () => {
  it("moves the day and the time together", () => {
    expect(typeOn("fri 3pm", "2026-11-25T09:00:00")).toHaveBeenCalledWith("2026-11-27T15:00:00");
  });

  it("reads a day alone as all day", () => {
    expect(typeOn("fri", "2026-11-25T09:00:00")).toHaveBeenCalledWith("2026-11-27");
  });

  it("puts a bare time on the day already picked", () => {
    expect(typeOn("2pm", "2026-11-25T09:00:00", "2026-12-03")).toHaveBeenCalledWith(
      "2026-12-03T14:00:00"
    );
  });

  it("changes nothing for words with no date in them", () => {
    expect(typeOn("groceries", "2026-11-25T09:00:00")).not.toHaveBeenCalled();
  });
});
