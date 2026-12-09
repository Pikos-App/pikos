---
name: verify-desktop
description: Use to see a desktop change work in the real Tauri app, not just in Playwright's browser stand-in. Launches Pikos Verify, a debug build on a throwaway workspace, drives it by clicking, typing and reading the screen, and collects screenshots as evidence. Never touches the installed app, Staging, Beta or Alex's data.
---

# Verifying a change in the desktop app

`scripts/verify-desktop.mjs` builds and drives **Pikos Verify**: a debug build under its own
identifier, `app.pikos.desktop.verify`, carrying the verify driver (`PKOS-0245`). Reach for it
after the cheaper layers in `.agent/guides/testing-layers.md`, when what you need to see is the
shell around the UI: Tauri IPC, `asset://`, the production CSP, native windowing, the real writer
behind real IPC. A behaviour a unit or e2e test can prove still gets that test; this is the look,
not the proof that stays on the gate.

**Personal data never reaches it (GAR-0035), and you never work around that.** Pikos Verify opens
only its own data folder, which `launch` wipes first. The script and the app each refuse any other
identifier. The page in this build can't read files through the fs plugin or `save_asset`, and its
updater has no endpoint. Never point it at `app.pikos.desktop`, Staging or Beta, never copy a
workspace or anyone's files into its folder, and never screenshot anything but its window. If a
check refuses, stop and report it.

## Launch

```bash
node scripts/verify-desktop.mjs launch               # the tutorial a first launch plants
node scripts/verify-desktop.mjs launch --pages 500   # plus 500 seeded pages, for lists and calendar
```

It wipes Pikos Verify's data, logs and caches, builds the app in debug with the `verify-driver`
feature (the first build takes several minutes, later ones under a minute), opens it, and waits
for the workspace. The build goes through kit's build slot; if it says it is waiting, let it.
Building your branch is the point: launch again after each change.

The window opens on Alex's screen and takes focus. Keep runs short and `quit` when done.

## Doctor

```bash
node scripts/verify-desktop.mjs doctor
```

Checks node, pnpm and cargo, that the overlay still names Pikos Verify, that the build exists,
that the driver answers and is Pikos Verify, and that its workspace is inside its own data folder.
Every line must be ✓ before you drive. The app's own log is
`~/Library/Logs/app.pikos.desktop.verify/pikos.log`; read it first when something fails.

## Drive

Each command confirms it is talking to Pikos Verify before doing anything.

| Command | Does |
| --- | --- |
| `controls` | Every visible control as `role "name"`. Run it first: it is your map of the screen |
| `click "<name>" [role]` | Clicks the control with that accessible name, exact first, then a unique partial match |
| `type "<text>"` | Types into whatever has focus: a field, or the editor |
| `key <combo>` | A key the page handles: `Enter`, `Shift+Enter`, `Escape`, `ArrowDown`, `Mod+k` |
| `menu <id>` | A menu item, through the hook the native menu calls: `new_page`, `toggle_calendar` |
| `read [selector]` | The visible text of the window, or of one element |
| `eval '<js>'` | The body of an async function, run in the window; prints what it returns |
| `window [x y w h]` | The window's frame in points, after setting it. A frame set here can go below the minimum a drag is held to |
| `window-state [minimized\|fullscreen\|normal]` | Minimised, full screen and that drag minimum, as JSON. The change animates, so poll until it reads back |
| `menu-bar` | The menu bar as AppKit holds it, as JSON: each item's title, key, modifiers and whether it's enabled |
| `choose <menu> <item>…` | Clicks a menu item by the titles a person reads, through AppKit, after bringing the window forward. Predefined items like Undo and Minimize only work this way; prints each visible window's title and labels, so the About panel can be read |

Find controls by role and name, the way the e2e specs do, never by CSS class. After an action,
`read` or `controls` to see what changed rather than assuming. Edits reach the writer after an
800 ms debounce, and counters like the word count follow it, so wait before reading either
(`eval 'await new Promise((r) => setTimeout(r, 1500))'`). To confirm a write landed, read Pikos
Verify's own workspace, and only that one:
`sqlite3 -readonly ~/Library/Application\ Support/app.pikos.desktop.verify/default.sqlite`.

`eval` has the helpers `find`, `click`, `type`, `key`, `controls` and `settle` in scope, for a
step the commands don't cover:

```bash
node scripts/verify-desktop.mjs eval 'return document.querySelectorAll("[role=option]").length'
```

What it can't reach: events are dispatched in the page. A shortcut the page registers (`Mod+k`,
`Escape`) works through `key`; one only the native menu owns doesn't, so use `menu` with its id
from `apps/desktop/src-tauri/src/menu.rs`. A real key's default action (Tab moving focus) doesn't
happen. Native dialogs (file pickers, the save panel), drag and drop from Finder, notifications
and the system menu bar are outside the page. Those stay with a person, in the PR's "what to try
by hand". `controls` lists what is behind an open overlay too, so check `read` when a panel is up.

## Evidence

```bash
node scripts/verify-desktop.mjs screenshot ~/agent-output/pkos/<date>-<topic>/<what-it-shows>.png
```

The snapshot is WebKit's own picture of the window's web view: it needs no screen-recording
permission and can't capture anything else on the screen. Take one before and one after the
change where the difference is visible, named for what each shows, and save them under
`~/agent-output/pkos/<YYYY-MM-DD>-<topic>/`, never in the repo. Read each one back before citing it.

For a pull request, say in "how it was checked" what you launched, what you drove, and what you
saw, naming the screenshot files; attach the PNGs when the change is visual. A screenshot is
evidence for a reviewer, not a test: the behaviour still needs one on the gate.

## Cleanup

```bash
node scripts/verify-desktop.mjs quit      # between runs
node scripts/verify-desktop.mjs cleanup   # at the end: quits, removes its data, logs and caches
```

`cleanup` leaves the build in `apps/desktop/src-tauri/target/debug/bundle/macos/`, so the next
launch only recompiles what changed. `pnpm cleanup` sweeps build output with everything else.

## Feature map

What a fresh launch shows, and how to reach each area. Names are the accessible names `controls`
prints; confirm them there, since this list is a starting point, not a contract.

| Area | Reach it | Then |
| --- | --- | --- |
| Page list | Already open on the "Start here" folder | Rows are `link "<title>, <date>"`, each with `checkbox "Complete <title>"` |
| New page | `click "New page"` or `menu new_page` | Focus is in `Quick add input`: `type`, then `key Enter` (add and close), `key Mod+Enter` (stay open), `key Shift+Enter` (open it) |
| Editor | `click "<title>" link`, then `click "Page content" textbox` | `type` writes at the caret and `key Enter` starts a line; `type "/"` opens the slash menu (a bare `key /` doesn't); `read "[aria-label='Page content']"` reads it back |
| Page properties | The editor header | `Complete`, `Folder: …`, `Scheduled: …`, `Page reminders`, `Set recurrence`, `Priority: …`, `Tags: …` |
| Smart views | Sidebar | `Today <n>`, `Upcoming <n>`, `Inbox`; folders by name; `Trash` |
| Folders | `click "New folder"`, then `type` the name and `key Enter` | Right-click menus are native (`menu.rs`), so they are out of reach; use the same action's button or `menu <id>` |
| Calendar | `click "Calendar view"` or `menu toggle_calendar` | `Day view`, `Week view`, `Month view`, `Previous week`, `Next week`, `Jump to current week`; blocks are `button "<title>, <time>, <day>"` |
| Search and commands | `key Mod+k` or `click "Search"` | Focus is in the search field; `type`, then `read` |
| Settings | `click "Open settings"` or `menu settings`; `key Escape` closes | Sections `General`, `Calendar`, `Reminders`, `Calendar accounts`, `Your data`, `Shortcuts` |
| Focus timer | `click "Start focus timer"` | |
| Text size | `menu text_bigger`, `menu text_smaller`, `menu text_actual_size` | |

Out of reach here: calendar accounts need a live provider and the keychain, iCloud sync isn't in
this build, imports need a file picker, and the updater is off. Those are a person's, on Staging.

A seeded workspace (`launch --pages N`) fills lists and the calendar; its reminders can deliver
notifications from Pikos Verify while it runs.

## When it breaks

- **"isn't running"**: `launch` first, or it exited; read the log above.
- **"refusing to drive this app"**: something other than Pikos Verify answered, or its workspace
  is outside its folder. Don't work around it. Stop and report what it printed.
- **"no visible control named"**: run `controls`. The name may differ, the control may be behind
  a menu or dialog, or the window may be too narrow to show it.
- **"the script didn't run"**: a syntax error in `eval`'s body, or the page reloaded under it.
- **A blank screenshot**: the window was minimised or fully covered. Bring it forward and retake.
- **The build fails on `verify-driver`**: a release-profile build with the feature, which the
  driver refuses by design. Only `launch` builds it.
