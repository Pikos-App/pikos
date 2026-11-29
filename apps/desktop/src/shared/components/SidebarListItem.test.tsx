import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { InterfaceSettingsProvider } from "@/shared/context/InterfaceSettingsContext";

import { SidebarListItem } from "./SidebarListItem";

describe("SidebarListItem", () => {
  it("keeps its row height and drag transform inside a right-click trigger", () => {
    render(
      <InterfaceSettingsProvider>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <SidebarListItem
              dragStyle={{ transform: "translate3d(0px, 12px, 0)" }}
              inputRef={createRef()}
              isActive={false}
              isRenaming={false}
              label="Errands"
              onRenameCancel={() => {}}
              onRenameCommit={() => {}}
              onRenameStart={() => {}}
              onSelect={() => {}}
            >
              Errands
            </SidebarListItem>
          </ContextMenuTrigger>
        </ContextMenu>
      </InterfaceSettingsProvider>
    );

    const row = screen.getByRole("button", { name: "Errands" });

    expect(row.style.minHeight).toBe("calc(28px * var(--ui-text-scale, 1))");
    expect(row.style.transform).toBe("translate3d(0px, 12px, 0)");
  });
});
