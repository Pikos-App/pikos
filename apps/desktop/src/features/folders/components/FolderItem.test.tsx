import { DndContext } from "@dnd-kit/core";
import type { Folder } from "@pikos/core";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { InterfaceSettingsProvider } from "@/shared/context/InterfaceSettingsContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { FolderItem } from "./FolderItem";

const folder: Folder = {
  color: "#539BF5",
  createdAt: "2026-01-01T00:00:00",
  id: "folder-1",
  isExternalCalendar: false,
  name: "Errands",
  parentId: null,
  sortOrder: 0,
  updatedAt: "2026-01-01T00:00:00",
};

function renderItem({ isActive, pageCount }: { isActive: boolean; pageCount: number }) {
  renderWithProviders(
    <InterfaceSettingsProvider>
      <DndContext>
        <FolderItem
          folder={folder}
          isActive={isActive}
          isRenaming={false}
          onColorChange={vi.fn()}
          onDelete={vi.fn()}
          onRenameCancel={vi.fn()}
          onRenameCommit={vi.fn()}
          onRenameStart={vi.fn()}
          onSelect={vi.fn()}
          pageCount={pageCount}
        />
      </DndContext>
    </InterfaceSettingsProvider>
  );
  const row = screen.getByRole("button", { name: "Errands 4" });
  // jsdom applies no stylesheet, so whether the count shows is read from the classes that decide it.
  return { count: within(row).getByText("4").closest('[aria-hidden="true"]'), row };
}

describe("FolderItem's page count", () => {
  it("hides at rest and shows while the row is under the pointer or has keyboard focus", () => {
    const { count, row } = renderItem({ isActive: false, pageCount: 4 });

    expect(row).toHaveClass("group/row");
    expect(count).toHaveClass(
      "opacity-0",
      "group-hover/row:opacity-100",
      "group-focus-visible/row:opacity-100"
    );
  });

  it("shows while the folder is selected", () => {
    const { count } = renderItem({ isActive: true, pageCount: 4 });

    expect(count).not.toHaveClass("opacity-0");
  });

  it("says its count to a screen reader in its name while the count is hidden", () => {
    const { count, row } = renderItem({ isActive: false, pageCount: 4 });

    expect(row).toHaveAccessibleName("Errands 4");
    expect(count).toHaveAttribute("aria-hidden", "true");
  });
});
