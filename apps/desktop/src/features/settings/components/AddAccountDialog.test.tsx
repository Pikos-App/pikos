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
  it("offers both providers", () => {
    render();
    expect(screen.getByText("CalDAV")).toBeInTheDocument();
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
        "Waiting for your browser. Finish signing in there, or close this to stop waiting."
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
    fireEvent.click(screen.getByText("CalDAV"));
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
    fireEvent.click(screen.getByText("CalDAV"));

    const url = screen.getByLabelText("Server URL");
    expect(url).toHaveValue("");
    expect(url.getAttribute("placeholder")).toContain("example.com");
    expect(url.getAttribute("placeholder")).not.toContain("icloud.com");
  });

  it("names the field a disabled Connect is waiting on", () => {
    render();
    fireEvent.click(screen.getByText("CalDAV"));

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
    fireEvent.click(screen.getByText("CalDAV"));
    const url = screen.getByLabelText("Server URL");
    const warning = /password crosses the network unencrypted/;

    fireEvent.change(url, { target: { value: "http://nas.local:5232" } });
    expect(screen.getByText(warning)).toBeInTheDocument();

    fireEvent.change(url, { target: { value: "https://nas.local:5232" } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    fireEvent.change(url, { target: { value: "http://localhost:5232" } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it("submits trimmed credentials", async () => {
    const onConnect = vi.fn().mockResolvedValue(undefined);
    render({ onConnect });
    fireEvent.click(screen.getByText("CalDAV"));
    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() =>
      expect(onConnect).toHaveBeenCalledWith({
        baseUrl: "https://caldav.example.com/",
        displayName: "me@example.com · https://caldav.example.com/",
        password: "app-pw",
        username: "me@example.com",
      })
    );
  });

  it("reduces what was typed to one spelling of the server", async () => {
    const onConnect = vi.fn().mockResolvedValue(undefined);
    render({ onConnect });
    fireEvent.click(screen.getByText("CalDAV"));
    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "caldav.icloud.com" },
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() =>
      expect(onConnect).toHaveBeenCalledWith(
        expect.objectContaining({ baseUrl: "https://caldav.icloud.com/" })
      )
    );
  });

  // qa: SYNC-03:3
  it("connects a bare host and the host in capitals as one account", async () => {
    const onConnect = vi.fn().mockResolvedValue(undefined);
    for (const [i, typed] of ["caldav.fastmail.com", "CALDAV.FASTMAIL.COM"].entries()) {
      render({ onConnect });
      fireEvent.click(screen.getByText("CalDAV"));
      fireEvent.change(screen.getByLabelText("Server URL"), { target: { value: typed } });
      fireEvent.change(screen.getByLabelText("Username"), { target: { value: "me@example.com" } });
      fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw" } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(i + 1));
      cleanup();
    }

    const identities = onConnect.mock.calls.map(
      ([args]) => (args as { displayName: string }).displayName
    );
    expect(identities).toEqual([
      "me@example.com · https://caldav.fastmail.com/",
      "me@example.com · https://caldav.fastmail.com/",
    ]);
  });

  it("shows the error and stays open when the connection fails", async () => {
    const onConnect = vi
      .fn()
      .mockRejectedValue(new StorageError("Invalid", "The server refused the sign-in."));
    const onOpenChange = vi.fn();
    render({ onConnect, onOpenChange });
    fireEvent.click(screen.getByText("CalDAV"));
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
    fireEvent.click(screen.getByText("CalDAV"));
    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(
      await screen.findByText(/^Couldn't reach the network while connecting the account/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/dns error/)).toBeNull();
  });

  it("Back returns to the provider picker", () => {
    render();
    fireEvent.click(screen.getByText("CalDAV"));
    expect(screen.getByLabelText("Server URL")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByLabelText("Server URL")).not.toBeInTheDocument();
    expect(screen.getByText("CalDAV")).toBeInTheDocument();
  });

  it("Cancel closes the dialog from the CalDAV form", () => {
    const onOpenChange = vi.fn();
    render({ onOpenChange });
    fireEvent.click(screen.getByText("CalDAV"));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
