import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConnectCalendarOffer } from "./BringInOffers";

const pages = vi.hoisted(() => ({ folders: [] as { isExternalCalendar: boolean }[] }));

vi.mock("@/shared/context/PagesContext", () => ({ usePages: () => pages }));
vi.mock("@/shared/context/UIContext", () => ({
  useUI: () => ({ setSettingsOpen: vi.fn(), setSettingsSection: vi.fn() }),
}));

describe("ConnectCalendarOffer", () => {
  beforeEach(() => {
    pages.folders = [{ isExternalCalendar: false }];
  });

  it("shows while only your own folders exist", () => {
    render(<ConnectCalendarOffer />);

    expect(screen.getByRole("button", { name: "Connect your calendar" })).toBeInTheDocument();
  });

  it("is gone once a calendar is connected", () => {
    pages.folders.push({ isExternalCalendar: true });

    const { container } = render(<ConnectCalendarOffer />);

    expect(container).toBeEmptyDOMElement();
  });
});
