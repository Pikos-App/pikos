// Credential body shared by the add-account and reconnect dialogs; each keeps its own title, description and submit.

import { caldavSendsPasswordInClear } from "@pikos/core";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FIELD_CLASS } from "@/shared/components/field";

import { APP_PASSWORD_HELP, APPLE_ACCOUNT_URL } from "./accountForm";

const FORM_INPUT_CLASS = cn(FIELD_CLASS, "w-full");

interface CaldavCredentialFormProps {
  password: string;
  onPasswordChange: (value: string) => void;
  /** Absent when the server is already known: an iCloud account, or one being reconnected. */
  server?: { url: string; onUrlChange: (value: string) => void };
  /** Absent when reconnecting, as the account already has its username. */
  user?: { name: string; onNameChange: (value: string) => void };
  /** Asks in Apple's words and links to where an app-specific password is made. */
  isICloud?: boolean;
  error: string | null;
  busy: boolean;
  submitLabel: string;
  busyLabel: string;
  onSubmit: () => void;
  secondaryLabel: string;
  onSecondary: () => void;
  /** Present when the secondary action is a step back rather than a way out. The step back then
   *  sits at the far left and Cancel beside the submit, as a Mac sheet orders them. */
  onCancel?: () => void;
}

/** Joins names as "a, b and c". */
function listWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export function CaldavCredentialForm({
  busy,
  busyLabel,
  error,
  isICloud = false,
  onCancel,
  onPasswordChange,
  onSecondary,
  onSubmit,
  password,
  secondaryLabel,
  server,
  submitLabel,
  user,
}: CaldavCredentialFormProps) {
  const missing = [
    server && !server.url.trim() && "a server URL",
    user && !user.name.trim() && (isICloud ? "your Apple Account email" : "a username"),
    !password && "an app password",
  ].filter((m): m is string => typeof m === "string");
  const canSubmit = missing.length === 0 && !busy;

  // Only once something is typed: an untouched form would list every field. The half-filled
  // form is the case worth naming, where Connect is grey and the reason isn't on screen.
  const started = !!(password || server?.url.trim() || user?.name.trim());

  // noValidate, since the URL field's native check would block Return with a bubble of its own
  // where the form names what's missing.
  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) onSubmit();
      }}
    >
      {server && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium">Server URL</span>
            <input
              autoCapitalize="off"
              autoComplete="url"
              autoCorrect="off"
              autoFocus
              className={FORM_INPUT_CLASS}
              onChange={(e) => server.onUrlChange(e.target.value)}
              placeholder="https://caldav.example.com"
              spellCheck={false}
              type="url"
              value={server.url}
            />
          </label>
          {caldavSendsPasswordInClear(server.url) && (
            <p className="-mt-1.5 text-xs text-due-soon">
              Without https://, your password crosses the network unencrypted.
            </p>
          )}
        </>
      )}
      {user && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium">
            {isICloud ? "Apple Account email" : "Username"}
          </span>
          <input
            autoCapitalize="off"
            autoComplete="username"
            autoCorrect="off"
            autoFocus={!server}
            className={FORM_INPUT_CLASS}
            onChange={(e) => user.onNameChange(e.target.value)}
            placeholder="you@example.com"
            spellCheck={false}
            value={user.name}
          />
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium">App password</span>
        <input
          autoComplete="current-password"
          autoFocus={!user}
          className={FORM_INPUT_CLASS}
          onChange={(e) => onPasswordChange(e.target.value)}
          placeholder="app-specific password"
          type="password"
          value={password}
        />
      </label>
      {isICloud ? (
        <p className="-mt-1.5 text-xs text-subtle">
          Not your usual password. Make one at{" "}
          <Button asChild variant="link">
            <a href={APPLE_ACCOUNT_URL} rel="noreferrer" target="_blank">
              account.apple.com
            </a>
          </Button>
          , under Sign-In and Security, then App-Specific Passwords.
        </p>
      ) : (
        <Button asChild className="-mt-1.5 self-start" variant="link">
          <a href={APP_PASSWORD_HELP} rel="noreferrer" target="_blank">
            How to generate an app password
          </a>
        </Button>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
      {!error && !busy && started && missing.length > 0 && (
        <p className="text-xs text-subtle">Needs {listWords(missing)}.</p>
      )}

      <div className="mt-1 flex justify-end gap-2">
        <Button
          className={onCancel && "mr-auto"}
          disabled={busy}
          onClick={onSecondary}
          type="button"
        >
          {secondaryLabel}
        </Button>
        {onCancel && (
          <Button disabled={busy} onClick={onCancel} type="button">
            Cancel
          </Button>
        )}
        <Button disabled={!canSubmit} type="submit" variant="primary">
          {busy ? busyLabel : submitLabel}
        </Button>
      </div>
    </form>
  );
}
