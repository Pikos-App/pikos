import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConnectCalendarOffer, QuietCalendarOffer } from "./BringInOffers";

const pages = vi.hoisted(() => ({ folders: [] as { isExternalCalendar: boolean }[] }));

vi.mock("@/shared/context/PagesContext", () => ({ usePages: () => pages }));
vi.mock("@/shared/context/UIContext", () => ({
  useUI: () => ({ setSettingsOpen: vi.fn(), setSettingsSection: vi.fn() }),
}));

describe.each([
  { name: "Connect your calendar", Offer: ConnectCalendarOffer },
  { name: "Connect a calendar", Offer: QuietCalendarOffer },
])("$name", ({ name, Offer }) => {
  beforeEach(() => {
    pages.folders = [{ isExternalCalendar: false }];
  });

  it("shows while only your own folders exist", () => {
    render(<Offer />);

    expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });

  it("is gone once a calendar is connected", () => {
    pages.folders.push({ isExternalCalendar: true });

    const { container } = render(<Offer />);

    expect(container).toBeEmptyDOMElement();
  });
});
