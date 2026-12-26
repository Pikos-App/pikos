import { StorageError } from "@pikos/core";
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AddAccountDialog } from "./AddAccountDialog";

function render(props?: {
  googleAvailable?: boolean;
  onConnect?: (data: unknown) => Promise<void>;
  onConnectGoogle?: () => Promise<void>;
  onOpenChange?: (open: boolean) => void;
}) {
  return rtlRender(
    <AddAccountDialog
      googleAvailable={props?.googleAvailable ?? true}
      onConnect={props?.onConnect ?? (() => Promise.resolve())}
      onConnectGoogle={props?.onConnectGoogle ?? (() => Promise.resolve())}
      onOpenChange={props?.onOpenChange ?? (() => {})}
      open
    />
  );
}

afterEach(cleanup);

function fillForm() {
  fireEvent.change(screen.getByLabelText("Server URL"), {
    target: { value: "  https://caldav.example.com  " },
  });
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "  me@example.com  " } });
  fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw" } });
}

describe("AddAccountDialog", () => {
  it("offers iCloud, Google and any other calendar", () => {
    render();
    expect(screen.getByText("iCloud")).toBeInTheDocument();
    expect(screen.getByText("Other calendar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Google Calendar/ })).toBeEnabled();
  });

  // See `googleAvailable` in useCalendarSync.ts for why: shown-but-disabled, not
  // hidden, when the build carries no OAuth client.
  it("disables Google when the build carries no OAuth client", () => {
    render({ googleAvailable: false });
    expect(screen.getByRole("button", { name: /Google Calendar/ })).toBeDisabled();
    expect(screen.getByText("Not available in this build")).toBeInTheDocument();
  });

  it("starts the Google grant and waits on the browser", async () => {
    let finish: () => void = () => {};
    const onConnectGoogle = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const onOpenChange = vi.fn();
    render({ onConnectGoogle, onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: /Google Calendar/ }));

    expect(onConnectGoogle).toHaveBeenCalled();
    // Why the waiting state exists: see submitGoogle in AddAccountDialog.tsx.
    expect(
      await screen.findByText(
        "Waiting for your browser. Finish signing in there, or cancel to stop waiting."
      )
    ).toBeInTheDocument();

    finish();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  // Closing the browser without consenting leaves the grant pending for the five minutes the
  // loopback listener holds its port; one boolean covering both waits made that undismissable.
  it("can be dismissed while the Google grant is still pending", async () => {
    const onConnectGoogle = vi.fn(() => new Promise<void>(() => {}));
    const onOpenChange = vi.fn();
    render({ onConnectGoogle, onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: /Google Calendar/ }));
    await screen.findByText(/Waiting for your browser/);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("Cancel closes the picker, even while the Google grant is pending", async () => {
    const onConnectGoogle = vi.fn(() => new Promise<void>(() => {}));
    const onOpenChange = vi.fn();
    render({ onConnectGoogle, onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: /Google Calendar/ }));
    await screen.findByText(/Waiting for your browser/);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  // The grant is abandoned, not cancelled: the account still lands if the user goes
  // back and finishes, so a late success must not reopen a dialog they have closed.
  it("ignores a Google grant that finishes after the dialog was dismissed", async () => {
    let finish: () => void = () => {};
    const onConnectGoogle = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const onOpenChange = vi.fn();
    render({ onConnectGoogle, onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: /Google Calendar/ }));
    await screen.findByText(/Waiting for your browser/);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    onOpenChange.mockClear();

    finish();
    await waitFor(() => expect(onConnectGoogle).toHaveBeenCalled());
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("returns to the picker with an error when the Google grant fails", async () => {
    const onConnectGoogle = vi
      .fn()
      .mockRejectedValue(new StorageError("Invalid", "Authorization was cancelled"));
    const onOpenChange = vi.fn();
    render({ onConnectGoogle, onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: /Google Calendar/ }));

    expect(await screen.findByText("Authorization was cancelled")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("button", { name: /Google Calendar/ })).toBeEnabled();
  });

  it("keeps Connect disabled until every field is filled", () => {
    render();
    fireEvent.click(screen.getByText("Other calendar"));
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "https://caldav.example.com" },
    });
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();

    fillForm();
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
  });

  // The Server URL placeholder was a real iCloud URL above two obvious examples, so an iCloud user
  // read the field as answered and met a Connect button that stayed grey and said nothing.
  it("offers a server URL you cannot mistake for a value", () => {
    render();
    fireEvent.click(screen.getByText("Other calendar"));

    const url = screen.getByLabelText("Server URL");
    expect(url).toHaveValue("");
    expect(url.getAttribute("placeholder")).toContain("example.com");
    expect(url.getAttribute("placeholder")).not.toContain("icloud.com");
  });

  it("names the field a disabled Connect is waiting on", () => {
    render();
    fireEvent.click(screen.getByText("Other calendar"));

    expect(screen.queryByText(/^Needs /)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "https://caldav.example.com" },
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "me@example.com" },
    });

    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(screen.getByText("Needs an app password.")).toBeInTheDocument();
  });

  // qa: SYNC-33
  it("warns that plain http to another machine sends the password unencrypted", () => {
    render();
    fireEvent.click(screen.getByText("Other calendar"));
    const url = screen.getByLabelText("Server URL");
    const warning = /password crosses the network unencrypted/;

    fireEvent.change(url, { target: { value: "http://nas.local:5232" } });
    expect(screen.getByText(warning)).toBeInTheDocument();

    fireEvent.change(url, { target: { value: "https://nas.local:5232" } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    fireEvent.change(url, { target: { value: "http://localhost:5232" } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it("sends the server and username as typed", async () => {
    const onConnect = vi.fn().mockResolvedValue(undefined);
    render({ onConnect });
    fireEvent.click(screen.getByText("Other calendar"));
    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() =>
      expect(onConnect).toHaveBeenCalledWith({
        baseUrl: "https://caldav.example.com",
        password: "app-pw",
        username: "  me@example.com  ",
      })
    );
  });

  it("connects iCloud from an email and an app password, and fills in the server", async () => {
    const onConnect = vi.fn().mockResolvedValue(undefined);
    render({ onConnect });
    fireEvent.click(screen.getByText("iCloud"));
    expect(screen.queryByLabelText("Server URL")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "account.apple.com" })).toHaveAttribute(
      "href",
      "https://account.apple.com"
    );

    fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw" } });
    expect(screen.getByText("Needs your Apple Account email.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Apple Account email"), {
      target: { value: "me@icloud.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() =>
      expect(onConnect).toHaveBeenCalledWith({
        baseUrl: "https://caldav.icloud.com",
        password: "app-pw",
        username: "me@icloud.com",
      })
    );
  });

  it("forgets the password typed for iCloud when another calendar is picked", () => {
    render();
    fireEvent.click(screen.getByText("iCloud"));
    fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByText("Other calendar"));

    expect(screen.getByLabelText("App password")).toHaveValue("");
  });

  it("shows the error and stays open when the connection fails", async () => {
    const onConnect = vi
      .fn()
      .mockRejectedValue(new StorageError("Invalid", "The server refused the sign-in."));
    const onOpenChange = vi.fn();
    render({ onConnect, onOpenChange });
    fireEvent.click(screen.getByText("Other calendar"));
    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(await screen.findByText("The server refused the sign-in.")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("names the network, not the password, when the server can't be reached", async () => {
    const onConnect = vi
      .fn()
      .mockRejectedValue(new StorageError("Network", "network: CalDAV network error: dns error"));
    render({ onConnect, onOpenChange: vi.fn() });
    fireEvent.click(screen.getByText("Other calendar"));
    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(
      await screen.findByText(/^Couldn’t reach the network while connecting the account/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/dns error/)).toBeNull();
  });

  it("Back returns to the provider picker", () => {
    render();
    fireEvent.click(screen.getByText("Other calendar"));
    expect(screen.getByLabelText("Server URL")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByLabelText("Server URL")).not.toBeInTheDocument();
    expect(screen.getByText("Other calendar")).toBeInTheDocument();
  });

  it("Cancel closes the dialog from the form", () => {
    const onOpenChange = vi.fn();
    render({ onOpenChange });
    fireEvent.click(screen.getByText("Other calendar"));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
