//! The application menu: what it contains, and what each item does.

use std::time::Duration;

use tauri::menu::{
    AboutMetadataBuilder, Menu, MenuBuilder, MenuEvent, MenuItemBuilder, PredefinedMenuItem,
    Submenu, SubmenuBuilder,
};
use tauri::{AppHandle, Manager, Runtime};

use crate::error::{AppError, AppResult};

pub fn build<R: Runtime>(handle: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let settings = MenuItemBuilder::new("Settings…")
        .id("settings")
        .accelerator("CmdOrCtrl+,")
        .build(handle)?;
    let check_updates = MenuItemBuilder::new("Check for Updates…")
        .id("check_updates")
        .build(handle)?;
    let quit = MenuItemBuilder::new("Quit Pikos")
        .id(QUIT)
        .accelerator("CmdOrCtrl+Q")
        .build(handle)?;
    let app_menu = SubmenuBuilder::new(handle, "Pikos")
        .about(Some(
            AboutMetadataBuilder::new()
                .name(Some("Pikos"))
                .version(Some(env!("CARGO_PKG_VERSION")))
                .short_version(Some(env!("PIKOS_GIT_COMMIT")))
                .authors(Some(vec!["Alex King".into()]))
                .copyright(Some("© 2026 Alex King"))
                .license(Some("BUSL-1.1"))
                .website(Some("https://pikos.app"))
                .website_label(Some("pikos.app"))
                .comments(Some("Local-first notes, tasks, and calendar"))
                .build(),
        ))
        .separator()
        .item(&check_updates)
        .separator()
        .item(&settings)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;

    let new_page = MenuItemBuilder::new("New Page")
        .id("new_page")
        .accelerator("CmdOrCtrl+N")
        .build(handle)?;
    let close_page = MenuItemBuilder::new("Close Page")
        .id("close_page")
        .accelerator("CmdOrCtrl+W")
        .build(handle)?;
    let export_page = MenuItemBuilder::new("Export Page as Markdown")
        .id("export_page")
        .accelerator("CmdOrCtrl+Shift+E")
        .enabled(false)
        .build(handle)?;
    // No key: ⌘⌫ deletes text in a field, and ⇧⌘⌫ deletes the block in an open calendar popover.
    let delete_page = MenuItemBuilder::new("Delete Page")
        .id("delete_page")
        .build(handle)?;
    let new_folder = MenuItemBuilder::new("New Folder")
        .id("new_folder")
        .build(handle)?;
    let import = MenuItemBuilder::new("Import…").id("import").build(handle)?;
    let file_menu = SubmenuBuilder::with_id(handle, FILE_MENU, "File")
        .item(&new_page)
        .item(&new_folder)
        .item(&close_page)
        .separator()
        .item(&import)
        .separator()
        .item(&export_page)
        .separator()
        .item(&delete_page)
        .build()?;

    let find = MenuItemBuilder::new("Find…")
        .id("find")
        .accelerator("CmdOrCtrl+F")
        .enabled(false)
        .build(handle)?;
    let find_next = MenuItemBuilder::new("Find Next")
        .id("find_next")
        .accelerator("CmdOrCtrl+G")
        .enabled(false)
        .build(handle)?;
    let find_previous = MenuItemBuilder::new("Find Previous")
        .id("find_previous")
        .accelerator("CmdOrCtrl+Shift+G")
        .enabled(false)
        .build(handle)?;
    // No ⌘E, the usual key for it: the editor gives ⌘E to inline code.
    let find_use_selection = MenuItemBuilder::new("Use Selection for Find")
        .id("find_use_selection")
        .enabled(false)
        .build(handle)?;
    let find_menu = SubmenuBuilder::with_id(handle, FIND_MENU, "Find")
        .item(&find)
        .item(&find_next)
        .item(&find_previous)
        .item(&find_use_selection)
        .build()?;

    let edit_menu = SubmenuBuilder::with_id(handle, EDIT_MENU, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&find_menu)
        .build()?;

    let format_menu = format_menu(handle)?;
    let page_menu = page_menu(handle)?;

    let search = MenuItemBuilder::new("Search…")
        .id("search")
        .accelerator("CmdOrCtrl+K")
        .build(handle)?;
    // No key: ⇧⌘K links the selected text while there is one.
    let run_command = MenuItemBuilder::new("Run a Command…")
        .id("run_command")
        .build(handle)?;

    let text_bigger = MenuItemBuilder::new("Bigger Text")
        .id("text_bigger")
        .accelerator("CmdOrCtrl+=")
        .build(handle)?;
    let text_smaller = MenuItemBuilder::new("Smaller Text")
        .id("text_smaller")
        .accelerator("CmdOrCtrl+-")
        .build(handle)?;
    let text_actual_size = MenuItemBuilder::new("Actual Size")
        .id("text_actual_size")
        .accelerator("CmdOrCtrl+0")
        .build(handle)?;

    // No key: the calendar's T is a bare letter, which a menu would take from every text field.
    let go_to_today = MenuItemBuilder::new("Go to Today")
        .id("go_to_today")
        .build(handle)?;

    // No keys: the calendar's D, W and M are bare letters too, and Cmd+1 to 9 open folders.
    let day_view = MenuItemBuilder::new("Day View")
        .id("calendar_day_view")
        .build(handle)?;
    let week_view = MenuItemBuilder::new("Week View")
        .id("calendar_week_view")
        .build(handle)?;
    let month_view = MenuItemBuilder::new("Month View")
        .id("calendar_month_view")
        .build(handle)?;

    let toggle_sidebar = MenuItemBuilder::new("Hide Sidebar")
        .id("toggle_sidebar")
        .accelerator("CmdOrCtrl+\\")
        .build(handle)?;
    let toggle_calendar = MenuItemBuilder::new("Show Calendar")
        .id("toggle_calendar")
        .accelerator("CmdOrCtrl+Shift+C")
        .build(handle)?;

    let go_back = MenuItemBuilder::new("Back")
        .id("go_back")
        .accelerator("CmdOrCtrl+[")
        .build(handle)?;
    let go_forward = MenuItemBuilder::new("Forward")
        .id("go_forward")
        .accelerator("CmdOrCtrl+]")
        .build(handle)?;

    let taller_hours = MenuItemBuilder::new("Taller Calendar Hours")
        .id("calendar_density_up")
        .accelerator("Alt+CmdOrCtrl+=")
        .build(handle)?;
    let shorter_hours = MenuItemBuilder::new("Shorter Calendar Hours")
        .id("calendar_density_down")
        .accelerator("Alt+CmdOrCtrl+-")
        .build(handle)?;
    let reset_hours = MenuItemBuilder::new("Reset Calendar Hours")
        .id("calendar_density_reset")
        .accelerator("Alt+CmdOrCtrl+0")
        .build(handle)?;

    let view_menu = SubmenuBuilder::with_id(handle, VIEW_MENU, "View")
        .item(&search)
        .item(&run_command)
        .separator()
        .item(&toggle_sidebar)
        .separator()
        .item(&text_bigger)
        .item(&text_smaller)
        .item(&text_actual_size)
        .separator()
        .item(&toggle_calendar)
        .item(&day_view)
        .item(&week_view)
        .item(&month_view)
        .item(&go_to_today)
        .item(&taller_hours)
        .item(&shorter_hours)
        .item(&reset_hours)
        .separator()
        .item(&go_back)
        .item(&go_forward)
        .build()?;

    let zoom = PredefinedMenuItem::maximize(handle, Some("Zoom"))?;
    let window_menu = SubmenuBuilder::new(handle, "Window")
        .minimize()
        .item(&zoom)
        .separator()
        .fullscreen()
        .separator()
        .bring_all_to_front()
        .build()?;

    let help_docs = MenuItemBuilder::new("Pikos FAQ")
        .id(HELP_DOCS)
        .build(handle)?;
    let help_guides = MenuItemBuilder::new("Guides")
        .id(HELP_GUIDES)
        .build(handle)?;
    let help_release_notes = MenuItemBuilder::new("Release Notes")
        .id(HELP_RELEASE_NOTES)
        .build(handle)?;
    let help_shortcuts = MenuItemBuilder::new("Keyboard Shortcuts")
        .id("keyboard_shortcuts")
        .accelerator("CmdOrCtrl+/")
        .build(handle)?;
    let help_bug = MenuItemBuilder::new("Report a Bug")
        .id(HELP_BUG)
        .build(handle)?;
    let help_menu = SubmenuBuilder::new(handle, "Help")
        .item(&help_docs)
        .item(&help_guides)
        .item(&help_release_notes)
        .item(&help_shortcuts)
        .separator()
        .item(&help_bug)
        .build()?;

    MenuBuilder::new(handle)
        .item(&app_menu)
        .item(&file_menu)
        .item(&edit_menu)
        .item(&format_menu)
        .item(&page_menu)
        .item(&view_menu)
        .item(&window_menu)
        .item(&help_menu)
        .build()
}

const FILE_MENU: &str = "file";
const EDIT_MENU: &str = "edit";
const FIND_MENU: &str = "find_menu";
const FORMAT_MENU: &str = "format";
const PAGE_MENU: &str = "page_menu";
const VIEW_MENU: &str = "view";

/// What the list row's menu does to a page, for the open page or the selection. None takes a key:
/// Space already completes in the list, and a menu key would take it from every text field.
const PAGE_ITEMS: [(&str, &str); 6] = [
    ("page_complete", "Complete"),
    ("page_skip", "Skip"),
    ("page_today", "Today"),
    ("page_tomorrow", "Tomorrow"),
    ("page_move_to_folder", "Move to Folder…"),
    ("page_rename", "Rename"),
];

/// The page toolbar's Focus, for the open page alone. It is lit by the timer rather than by the
/// list, so it stays out of `PAGE_ITEMS` and keeps its state when the list dims those.
const PAGE_FOCUS: &str = "page_focus";

/// The editor's marks, each with the key the editor already binds to it.
const FORMAT_MARKS: [(&str, &str, &str); 5] = [
    ("format_bold", "Bold", "CmdOrCtrl+B"),
    ("format_italic", "Italic", "CmdOrCtrl+I"),
    ("format_underline", "Underline", "CmdOrCtrl+U"),
    ("format_strike", "Strikethrough", "CmdOrCtrl+Shift+S"),
    ("format_code", "Inline Code", "CmdOrCtrl+E"),
];

/// The block types the slash menu offers, in its order.
const FORMAT_BLOCKS: [(&str, &str); 11] = [
    ("block_heading_1", "Heading 1"),
    ("block_heading_2", "Heading 2"),
    ("block_heading_3", "Heading 3"),
    ("block_bullet_list", "Bullet List"),
    ("block_numbered_list", "Numbered List"),
    ("block_task_list", "Task List"),
    ("block_code_block", "Code Block"),
    ("block_quote", "Quote"),
    ("block_horizontal_rule", "Horizontal Rule"),
    ("block_table", "Table"),
    ("block_image", "Image…"),
];

fn format_menu<R: Runtime>(handle: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    let mut menu = SubmenuBuilder::with_id(handle, FORMAT_MENU, "Format");

    for (id, title, accelerator) in FORMAT_MARKS {
        let item = MenuItemBuilder::new(title)
            .id(id)
            .accelerator(accelerator)
            .enabled(false)
            .build(handle)?;
        menu = menu.item(&item);
    }

    menu = menu.separator();

    for (id, title) in FORMAT_BLOCKS {
        let item = MenuItemBuilder::new(title)
            .id(id)
            .enabled(false)
            .build(handle)?;
        menu = menu.item(&item);
    }

    menu.build()
}

fn page_menu<R: Runtime>(handle: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    let item = |(id, title): (&str, &str)| {
        MenuItemBuilder::new(title)
            .id(id)
            .enabled(false)
            .build(handle)
    };
    let [complete, skip, today, tomorrow, move_to_folder, rename] = PAGE_ITEMS;

    SubmenuBuilder::with_id(handle, PAGE_MENU, "Page")
        .item(&item(complete)?)
        .item(&item(skip)?)
        .item(&item(today)?)
        .item(&item(tomorrow)?)
        .separator()
        .item(&item(move_to_folder)?)
        .item(&item(rename)?)
        .separator()
        .item(&item((PAGE_FOCUS, "Start Focus Timer"))?)
        .build()
}

/// Dims the Page menu while the list has no open or selected page, since each item acts on one.
/// It is built dimmed and the list turns it on once it has one.
#[tauri::command]
pub async fn set_page_list_menu_enabled<R: Runtime>(
    app: AppHandle<R>,
    enabled: bool,
) -> AppResult<()> {
    let menu_error = |e: tauri::Error| AppError::Internal(format!("page list menu: {e}"));
    let Some(page_menu) = app
        .menu()
        .and_then(|menu| menu.get(PAGE_MENU))
        .and_then(|item| item.as_submenu().cloned())
    else {
        return Ok(());
    };

    for item in page_menu.items().map_err(menu_error)? {
        let Some(item) = item.as_menuitem() else {
            continue;
        };

        let is_focus = item.id() == PAGE_FOCUS;
        if !is_focus {
            item.set_enabled(enabled).map_err(menu_error)?;
        }
    }

    Ok(())
}

/// Lights Page › Start Focus Timer while a page is open, and names it Stop Focus Timer while the
/// timer runs. The page's timer tells it whenever either changes.
#[tauri::command]
pub async fn set_focus_menu_item<R: Runtime>(
    app: AppHandle<R>,
    enabled: bool,
    running: bool,
) -> AppResult<()> {
    let menu_error = |e: tauri::Error| AppError::Internal(format!("focus menu item: {e}"));
    let Some(item) = app
        .menu()
        .and_then(|menu| menu.get(PAGE_MENU))
        .and_then(|item| item.as_submenu().cloned())
        .and_then(|page_menu| page_menu.get(PAGE_FOCUS))
        .and_then(|item| item.as_menuitem().cloned())
    else {
        return Ok(());
    };

    let title = if running {
        "Stop Focus Timer"
    } else {
        "Start Focus Timer"
    };
    item.set_text(title).map_err(menu_error)?;
    item.set_enabled(enabled).map_err(menu_error)?;

    Ok(())
}

/// Dims the Format menu, Edit › Find and File › Export Page while no page is open, since each acts
/// on the open page. They are built dimmed and the editor turns them on once it has a page.
#[tauri::command]
pub async fn set_page_menu_enabled<R: Runtime>(app: AppHandle<R>, enabled: bool) -> AppResult<()> {
    let menu_error = |e: tauri::Error| AppError::Internal(format!("page menu: {e}"));
    let Some(menu) = app.menu() else {
        return Ok(());
    };

    let format = menu
        .get(FORMAT_MENU)
        .and_then(|item| item.as_submenu().cloned());
    let find = menu
        .get(EDIT_MENU)
        .and_then(|item| item.as_submenu().cloned())
        .and_then(|edit| edit.get(FIND_MENU))
        .and_then(|item| item.as_submenu().cloned());

    let export_page = menu
        .get(FILE_MENU)
        .and_then(|item| item.as_submenu().cloned())
        .and_then(|file| file.get("export_page"))
        .and_then(|item| item.as_menuitem().cloned());
    if let Some(item) = export_page {
        item.set_enabled(enabled).map_err(menu_error)?;
    }

    for submenu in [format, find].into_iter().flatten() {
        for item in submenu.items().map_err(menu_error)? {
            if let Some(item) = item.as_menuitem() {
                item.set_enabled(enabled).map_err(menu_error)?;
            }
        }
    }

    Ok(())
}

/// Names View's sidebar and calendar items for what a click will do, Hide while the pane shows
/// and Show while it doesn't, as a Mac app's View menu does. The window tells it whenever either
/// pane changes.
#[tauri::command]
pub async fn set_view_menu_titles<R: Runtime>(
    app: AppHandle<R>,
    sidebar_shown: bool,
    calendar_shown: bool,
) -> AppResult<()> {
    let menu_error = |e: tauri::Error| AppError::Internal(format!("view menu: {e}"));
    let Some(view_menu) = app
        .menu()
        .and_then(|menu| menu.get(VIEW_MENU))
        .and_then(|item| item.as_submenu().cloned())
    else {
        return Ok(());
    };

    let sidebar = if sidebar_shown {
        "Hide Sidebar"
    } else {
        "Show Sidebar"
    };
    let calendar = if calendar_shown {
        "Hide Calendar"
    } else {
        "Show Calendar"
    };

    for (id, title) in [("toggle_sidebar", sidebar), ("toggle_calendar", calendar)] {
        if let Some(item) = view_menu
            .get(id)
            .and_then(|item| item.as_menuitem().cloned())
        {
            item.set_text(title).map_err(menu_error)?;
        }
    }

    Ok(())
}

const QUIT: &str = "quit";

/// How long Quit waits for the window to save before the app exits anyway, so a stuck
/// write can't keep Pikos open.
const QUIT_DEADLINE: Duration = Duration::from_secs(3);

/// Quit by closing the window, whose close handler saves every pending edit first and
/// whose closing ends the app. The predefined Quit ended the process at once and lost
/// up to two debounces of typing.
pub(crate) fn quit<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else {
        end(app);
        return;
    };

    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_DEADLINE);
        end(&handle);
    });

    if window.close().is_err() {
        end(app);
    }
}

/// When macOS asked to quit, it is waiting on an answer and ends the app itself once given one.
fn end<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    if crate::quit_request::reply_if_waiting() {
        return;
    }

    app.exit(0);
}

const HELP_DOCS: &str = "help_docs";
const HELP_GUIDES: &str = "help_guides";
const HELP_RELEASE_NOTES: &str = "help_release_notes";
const HELP_BUG: &str = "help_bug";

fn help_url(id: &str) -> Option<String> {
    match id {
        HELP_DOCS => Some("https://pikos.app/faq".into()),
        HELP_GUIDES => Some("https://pikos.app/guides".into()),
        HELP_RELEASE_NOTES => Some("https://pikos.app/release-notes".into()),
        HELP_BUG => {
            let os = if cfg!(target_os = "macos") {
                "macOS"
            } else {
                "Linux"
            };
            Some(format!(
                "https://pikos.app/bugs?os={}&version={}",
                os,
                env!("CARGO_PKG_VERSION"),
            ))
        }
        _ => None,
    }
}

pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id = event.id().0.clone();
    if let Some(url) = help_url(&id) {
        if let Err(e) = tauri_plugin_opener::open_url(&url, None::<&str>) {
            log::warn!("menu: could not open {url}: {e}");
        }
        return;
    }
    if id == QUIT {
        quit(app);
        return;
    }
    match id.as_str() {
        "new_page"
        | "close_page"
        | "settings"
        | "toggle_sidebar"
        | "toggle_calendar"
        | "calendar_day_view"
        | "calendar_week_view"
        | "calendar_month_view"
        | "check_updates"
        | "keyboard_shortcuts"
        | "go_back"
        | "go_forward"
        | "calendar_density_up"
        | "calendar_density_down"
        | "calendar_density_reset"
        | "search"
        | "run_command"
        | "text_bigger"
        | "text_smaller"
        | "text_actual_size"
        | "go_to_today"
        | "export_page"
        | "delete_page"
        | "new_folder"
        | "import"
        | "find"
        | "find_next"
        | "find_previous"
        | "find_use_selection"
        | PAGE_FOCUS => forward_to_webview(app, &id),
        format_id if is_format_item(format_id) => forward_to_webview(app, &id),
        page_id if PAGE_ITEMS.iter().any(|(item, _)| *item == page_id) => {
            forward_to_webview(app, &id)
        }
        _ => {}
    }
}

fn is_format_item(id: &str) -> bool {
    FORMAT_MARKS.iter().any(|(mark, _, _)| *mark == id)
        || FORMAT_BLOCKS.iter().any(|(block, _)| *block == id)
}

pub(crate) fn forward_to_webview<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(format!(
            "window.__onMenuEvent && window.__onMenuEvent('{}')",
            id
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // qa: SET-10:4
    #[test]
    fn report_a_bug_opens_the_bug_page_with_the_os_and_version() {
        let url = help_url(HELP_BUG).expect("Report a Bug opens a page");
        let os = if cfg!(target_os = "macos") {
            "macOS"
        } else {
            "Linux"
        };
        assert_eq!(
            url,
            format!(
                "https://pikos.app/bugs?os={os}&version={}",
                env!("CARGO_PKG_VERSION")
            )
        );
    }
}
