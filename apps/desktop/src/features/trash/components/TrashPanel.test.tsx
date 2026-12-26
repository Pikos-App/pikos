import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";

import { type PagesContextValue, usePages } from "@/shared/context/PagesContext";
import { useWorkspace, type WorkspaceContextValue } from "@/shared/context/WorkspaceContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { TrashPanel } from "./TrashPanel";

type Api = { pages: PagesContextValue; workspace: WorkspaceContextValue };
const apiRef: { current: Api | null } = { current: null };

function CaptureApi() {
  const pages = usePages();
  const workspace = useWorkspace();
  useEffect(() => {
    apiRef.current = { pages, workspace };
  }, [pages, workspace]);
  return null;
}

function api(): Api {
  const current = apiRef.current;
  if (!current) throw new Error("api probe never mounted");
  return current;
}

describe("TrashPanel", () => {
  it("keeps the empty-trash question open with the reason when emptying fails", async () => {
    renderWithProviders(
      <>
        <CaptureApi />
        <TrashPanel onResizeStart={() => undefined} width={320} />
      </>
    );
    await waitFor(() => expect(api().workspace.storage).toBeTruthy());
    await act(async () => {
      const page = await api().pages.createPage({ title: "Doomed" });
      await api().pages.softDeletePage(page.id);
    });
    await screen.findByText("Doomed");
    vi.spyOn(api().workspace.storage!, "purgeTrashedPages").mockRejectedValueOnce(
      new Error("disk I/O error")
    );

    fireEvent.click(screen.getByRole("button", { name: "Empty trash…" }));
    const question = screen.getByRole("alertdialog", { name: "Empty the trash?" });
    fireEvent.click(within(question).getByRole("button", { name: "Empty trash" }));

    await waitFor(() =>
      expect(within(question).getByRole("alert")).toHaveTextContent(
        /Something went wrong while emptying the trash/
      )
    );
    expect(screen.getByRole("alertdialog", { name: "Empty the trash?" })).toBeInTheDocument();
  });
});
