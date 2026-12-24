//! `pikos skill`: the Claude skill for Pikos, which says what good Pikos pages look like, the
//! part the MCP server's tools can't teach. Built into the binary, so the copy it installs
//! matches the CLI that wrote it.

use std::path::PathBuf;

use crate::error::CliError;

const SKILL: &str = include_str!("../skill/SKILL.md");

pub fn print() {
    print!("{SKILL}");
}

/// Writes the skill to `~/.claude/skills/pikos/SKILL.md`. A copy there that differs is the
/// person's own, kept unless `force` says to replace it.
pub fn install(force: bool, json: bool) -> Result<(), CliError> {
    let path = installed_path()?;
    let existing = match std::fs::read_to_string(&path) {
        Ok(text) => Some(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => {
            return Err(CliError::internal(format!(
                "could not read {}: {e}",
                path.display()
            )))
        }
    };
    let is_current = existing.as_deref() == Some(SKILL);
    let is_theirs = existing.is_some() && !is_current;
    if is_theirs && !force {
        return Err(CliError::conflict(format!(
            "{} differs from the skill this pikos ships, so it was left alone. Pass --force to \
             replace it.",
            path.display()
        )));
    }

    if !is_current {
        let folder = path.parent().unwrap_or(&path);
        std::fs::create_dir_all(folder)
            .and_then(|()| std::fs::write(&path, SKILL))
            .map_err(|e| CliError::internal(format!("could not write {}: {e}", path.display())))?;
    }

    let outcome = match (is_current, is_theirs) {
        (true, _) => "already current",
        (false, true) => "replaced",
        (false, false) => "installed",
    };
    if json {
        crate::render::print_json(&serde_json::json!({ "path": path, "outcome": outcome }));
    } else {
        println!("Pikos skill {outcome} at {}", path.display());
    }
    Ok(())
}

fn installed_path() -> Result<PathBuf, CliError> {
    let home = std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .ok_or_else(|| {
            CliError::usage("HOME isn't set, so there's no ~/.claude to install into.")
        })?;

    Ok(PathBuf::from(home)
        .join(".claude")
        .join("skills")
        .join("pikos")
        .join("SKILL.md"))
}
