import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog, type ConfirmDialogProps } from "./confirm-dialog";

function renderDialog(props: Partial<ConfirmDialogProps> = {}) {
  render(
    <ConfirmDialog
      action={{ label: "Move", onSelect: vi.fn() }}
      description="Body"
      onOpenChange={vi.fn()}
      open
      title="Question?"
      {...props}
    />
  );

  return screen.getByRole("alertdialog", { name: "Question?" });
}

const FILLED = "[data-variant=primary], [data-variant=destructive]";

describe("ConfirmDialog", () => {
  afterEach(cleanup);

  it("lets Return confirm an action that deletes nothing", () => {
    const dialog = renderDialog();

    expect(within(dialog).getByRole("button", { name: "Move" })).toHaveFocus();
  });

  it("leaves Return on Cancel for a delete", () => {
    const dialog = renderDialog({
      action: { label: "Delete", onSelect: vi.fn(), tone: "destructive" },
    });

    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("fills only the action, however many answers there are", () => {
    const dialog = renderDialog({
      alternatives: [
        { label: "All dates", onSelect: vi.fn() },
        { label: "This and following dates", onSelect: vi.fn() },
      ],
    });

    const filled = dialog.querySelectorAll(FILLED);
    expect(filled).toHaveLength(1);
    expect(filled[0]).toHaveTextContent("Move");
    for (const name of ["All dates", "This and following dates", "Cancel"]) {
      expect(within(dialog).getByRole("button", { name })).toHaveAttribute(
        "data-variant",
        "default"
      );
    }
  });

  it("puts the other answers first, then Cancel, then the action", () => {
    const dialog = renderDialog({ alternatives: [{ label: "All dates", onSelect: vi.fn() }] });

    const order = within(dialog)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(order).toEqual(["All dates", "Cancel", "Move"]);
  });
});
