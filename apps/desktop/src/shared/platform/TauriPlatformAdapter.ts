// The only file that may reach for the Tauri plugins, window handles or shell-side commands;
// everything else takes the interface from @/shared/platform.
//
// Plugin modules are imported lazily inside each method: the dialog/fs/process plugins stay out
// of the entry chunk, and a plugin absent in a non-Tauri build fails at the call, not at module
// load, which keeps a browser preview booting.

import type {
  FocusMenuItem,
  NativeFileDrop,
  PickFileOptions,
  PlatformAdapter,
  PlatformDirEntry,
  PlatformNotificationSettings,
  PlatformWindowAction,
  ViewMenuPanes,
} from "@pikos/core";
import { resolveAssetPath } from "@pikos/core";
import { convertFileSrc } from "@tauri-apps/api/core";
import { appDataDir, appLogDir, join } from "@tauri-apps/api/path";

import { invokeCommand } from "@/shared/adapters/command";

export class TauriPlatformAdapter implements PlatformAdapter {
  async openExternal(url: string): Promise<void> {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  }

  async openPath(path: string): Promise<void> {
    const { openPath } = await import("@tauri-apps/plugin-opener");
    await openPath(path);
  }

  async revealInDir(path: string): Promise<void> {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(path);
  }

  async openLogFile(): Promise<void> {
    await this.openPath(await join(await appLogDir(), "pikos.log"));
  }

  async openBackupsDir(): Promise<void> {
    await this.revealInDir(await join(await appDataDir(), "backups"));
  }

  async relaunch(): Promise<void> {
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  }

  /** Turns the failure into `null`: an OS that can't answer and a missing shell are both "unknown".
   *  invokeCommand has already logged it. */
  async checkNotificationPermission(): Promise<boolean | null> {
    try {
      return await invokeCommand<boolean>("check_notification_permission");
      // eslint-disable-next-line pikos/no-silent-catch -- invokeCommand logged the failure, and null tells the panel to say it can't tell
    } catch {
      return null;
    }
  }

  requestNotificationPermission(): Promise<boolean> {
    return invokeCommand<boolean>("request_notification_permission");
  }

  async openNotificationSettings(): Promise<void> {
    await invokeCommand("open_notification_settings");
  }

  async applyNotificationSettings(settings: PlatformNotificationSettings): Promise<void> {
    await invokeCommand("update_notification_settings", { settings });
  }

  async replayHeldOpens(): Promise<void> {
    await invokeCommand("replay_held_opens");
  }

  async pickDirectory(title: string): Promise<string | null> {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({ directory: true, multiple: false, title });
    return typeof selected === "string" ? selected : null;
  }

  async pickFile({ extensions, filterName, title }: PickFileOptions): Promise<string | null> {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      filters: [{ extensions, name: filterName }],
      multiple: false,
      title,
    });
    if (!selected) return null;
    return typeof selected === "string" ? selected : (selected[0] ?? null);
  }

  async readTextFile(path: string): Promise<string> {
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    return readTextFile(path);
  }

  async readDir(path: string): Promise<PlatformDirEntry[]> {
    const { readDir } = await import("@tauri-apps/plugin-fs");
    const entries = await readDir(path);
    return entries.map((e) => ({ isDirectory: e.isDirectory, name: e.name }));
  }

  /** Known once `ensureAssetsDir` has run, which opening a workspace does before loading a page. */
  private assetsDir: string | null = null;

  async ensureAssetsDir(): Promise<void> {
    this.assetsDir = await invokeCommand<string>("init_assets_dir");
  }

  saveAsset(sourcePath: string): Promise<string> {
    return invokeCommand<string>("save_asset", { sourcePath });
  }

  saveAssetBytes(data: Uint8Array, extension: string): Promise<string> {
    return invokeCommand<string>("save_asset_bytes", { data: Array.from(data), ext: extension });
  }

  assetUrl(storedPath: string): string {
    return convertFileSrc(
      this.assetsDir ? resolveAssetPath(storedPath, this.assetsDir) : storedPath
    );
  }

  async onNativeFileDrop(handler: (drop: NativeFileDrop) => void): Promise<() => void> {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    return getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== "drop") return;
      handler({ paths: event.payload.paths, position: event.payload.position });
    });
  }

  async setWindowDecorations(enabled: boolean): Promise<void> {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setDecorations(enabled);
  }

  async windowAction(action: PlatformWindowAction): Promise<void> {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow()[action]();
  }

  async setPageMenuEnabled(enabled: boolean): Promise<void> {
    await invokeCommand("set_page_menu_enabled", { enabled });
  }

  async setPageListMenuEnabled(enabled: boolean): Promise<void> {
    await invokeCommand("set_page_list_menu_enabled", { enabled });
  }

  async setViewMenuTitles(panes: ViewMenuPanes): Promise<void> {
    await invokeCommand("set_view_menu_titles", { ...panes });
  }

  async setFocusMenuItem(item: FocusMenuItem): Promise<void> {
    await invokeCommand("set_focus_menu_item", { ...item });
  }
}
