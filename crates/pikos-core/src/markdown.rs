//! Convert ProseMirror/Tiptap JSON to Markdown.
//!
//! Lives here rather than in the desktop crate because export is not a desktop feature: a
//! phone that cannot produce it cannot get its owner's writing out. The conformance table is
//! shared so export and import never have two renderers.
//!
//! Handles the node types the Tiptap editor configuration produces:
//! doc, paragraph, heading(1-3), bulletList, orderedList, listItem,
//! taskList, taskItem, codeBlock, blockquote, horizontalRule, hardBreak,
//! pageLink, text with marks: bold, italic, strike, code, link, underline.

use serde_json::Value;

pub fn prosemirror_to_markdown(doc: &Value) -> String {
    let out = match doc.get("content").and_then(|c| c.as_array()) {
        Some(content) => block_pieces(content).concat(),
        None => String::new(),
    };
    let trimmed = out.trim_end();
    if trimmed.is_empty() {
        String::new()
    } else {
        format!("{}\n", trimmed)
    }
}

/// Lists that read back as one list when nothing but blank lines parts them.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ListFamily {
    /// Bullet and task lists both open with `-`.
    Dash,
    Numbered,
}

fn list_family(node: &Value) -> Option<ListFamily> {
    match node.get("type").and_then(|t| t.as_str()) {
        Some("bulletList" | "taskList") => Some(ListFamily::Dash),
        Some("orderedList") => Some(ListFamily::Numbered),
        _ => None,
    }
}

/// The same list written with the other marker (`*` for `-`, `1)` for `1.`), which
/// CommonMark reads as the start of a new list. Only the list's own items move;
/// nested items are indented and keep theirs.
fn with_alternate_marker(list: &str, family: ListFamily) -> String {
    list.lines()
        .map(|line| match family {
            ListFamily::Dash => match line.strip_prefix("- ") {
                Some(rest) => format!("* {rest}"),
                None => line.to_string(),
            },
            ListFamily::Numbered => {
                let digits = line.bytes().take_while(u8::is_ascii_digit).count();
                if digits > 0 && line[digits..].starts_with(". ") {
                    format!("{}){}", &line[..digits], &line[digits + 1..])
                } else {
                    line.to_string()
                }
            }
        })
        .fold(String::new(), |mut out, line| {
            out.push_str(&line);
            out.push('\n');
            out
        })
}

/// Each block's markdown with the blank line that parts it from the next, so the pieces join into
/// the markdown of the run, its trailing blank lines not yet trimmed.
pub(crate) fn block_pieces(nodes: &[Value]) -> Vec<String> {
    let len = nodes.len();
    let mut pieces = Vec::with_capacity(len);
    let mut previous: Option<(ListFamily, bool)> = None;
    for (i, node) in nodes.iter().enumerate() {
        let mut piece = String::new();
        match list_family(node) {
            Some(family) => {
                let alternate = previous.is_some_and(|(f, alt)| f == family && !alt);
                render_block(&mut piece, node, "");
                if alternate {
                    piece = with_alternate_marker(&piece, family);
                }
                previous = Some((family, alternate));
            }
            None => {
                render_block(&mut piece, node, "");
                if !is_empty_paragraph(node) {
                    previous = None;
                }
            }
        }
        // A block's separator is the blank line that parts it from the next; each empty paragraph
        // after it renders as one more blank line, which the importer reads back as that paragraph.
        if i + 1 < len && !is_empty_paragraph(node) {
            piece.push('\n');
        }
        pieces.push(piece);
    }

    pieces
}

/// True for a paragraph with no inline content, the importer's shape for a blank line
/// past the separating one. It gets no separator of its own (see `block_pieces`).
pub(crate) fn is_empty_paragraph(node: &Value) -> bool {
    node.get("type").and_then(|t| t.as_str()) == Some("paragraph")
        && node
            .get("content")
            .and_then(|c| c.as_array())
            .is_none_or(|a| a.is_empty())
}

/// `indent` is what each line of a block nested in a list opens with: its parents' markers' widths.
fn render_block(out: &mut String, node: &Value, indent: &str) {
    let node_type = node.get("type").and_then(|t| t.as_str()).unwrap_or("");
    match node_type {
        "paragraph" => {
            render_inline_content(out, node);
            out.push('\n');
        }
        "heading" => {
            let level = node
                .get("attrs")
                .and_then(|a| a.get("level"))
                .and_then(|l| l.as_u64())
                .unwrap_or(1) as usize;
            for _ in 0..level {
                out.push('#');
            }
            out.push(' ');
            render_inline_content(out, node);
            out.push('\n');
        }
        "codeBlock" => {
            let lang = node
                .get("attrs")
                .and_then(|a| a.get("language"))
                .and_then(|l| l.as_str())
                .unwrap_or("");
            out.push_str("```");
            out.push_str(lang);
            out.push('\n');
            for child in node
                .get("content")
                .and_then(|c| c.as_array())
                .into_iter()
                .flatten()
            {
                out.push_str(child.get("text").and_then(|t| t.as_str()).unwrap_or(""));
            }
            if !out.ends_with('\n') {
                out.push('\n');
            }
            out.push_str("```\n");
        }
        "blockquote" => {
            if let Some(content) = node.get("content").and_then(|c| c.as_array()) {
                render_quote(out, content);
            }
        }
        "bulletList" => {
            if let Some(items) = node.get("content").and_then(|c| c.as_array()) {
                for item in items {
                    render_list_item(out, item, indent, None);
                }
            }
        }
        "orderedList" => {
            let start = node
                .get("attrs")
                .and_then(|a| a.get("start"))
                .and_then(|s| s.as_u64())
                .unwrap_or(1) as usize;
            if let Some(items) = node.get("content").and_then(|c| c.as_array()) {
                for (i, item) in items.iter().enumerate() {
                    render_list_item(out, item, indent, Some(start + i));
                }
            }
        }
        "taskList" => {
            if let Some(items) = node.get("content").and_then(|c| c.as_array()) {
                for item in items {
                    render_task_item(out, item, indent);
                }
            }
        }
        "table" => {
            if let Some(rows) = node.get("content").and_then(|c| c.as_array()) {
                let mut table_rows: Vec<Vec<String>> = Vec::new();
                let mut is_first_row_header = false;

                for (ri, row) in rows.iter().enumerate() {
                    if let Some(cells) = row.get("content").and_then(|c| c.as_array()) {
                        let mut cell_texts: Vec<String> = Vec::new();
                        if ri == 0 {
                            is_first_row_header = cells.iter().any(|c| {
                                c.get("type").and_then(|t| t.as_str()) == Some("tableHeader")
                            });
                        }
                        for cell in cells {
                            let mut cell_out = String::new();
                            if let Some(content) = cell.get("content").and_then(|c| c.as_array()) {
                                for (pi, para) in content.iter().enumerate() {
                                    if pi > 0 {
                                        cell_out.push_str("<br>");
                                    }
                                    render_inline_within(&mut cell_out, para, Within::Cell);
                                }
                            }
                            cell_texts.push(cell_out);
                        }
                        table_rows.push(cell_texts);
                    }
                }

                if table_rows.is_empty() {
                    return;
                }

                let num_cols = table_rows.iter().map(|r| r.len()).max().unwrap_or(0);

                if let Some(header) = table_rows.first() {
                    out.push('|');
                    for col in 0..num_cols {
                        out.push(' ');
                        out.push_str(header.get(col).map(|s| s.as_str()).unwrap_or(""));
                        out.push_str(" |");
                    }
                    out.push('\n');

                    out.push('|');
                    for _ in 0..num_cols {
                        out.push_str(" --- |");
                    }
                    out.push('\n');
                }

                let start = if is_first_row_header { 1 } else { 0 };
                for row in table_rows.iter().skip(start) {
                    out.push('|');
                    for col in 0..num_cols {
                        out.push(' ');
                        out.push_str(row.get(col).map(|s| s.as_str()).unwrap_or(""));
                        out.push_str(" |");
                    }
                    out.push('\n');
                }
            }
        }
        "image" => {
            let attrs = node.get("attrs");
            let src = attrs
                .and_then(|a| a.get("src"))
                .and_then(|s| s.as_str())
                .unwrap_or("");
            let alt = attrs
                .and_then(|a| a.get("alt"))
                .and_then(|a| a.as_str())
                .unwrap_or("");
            let export_src = attrs
                .and_then(|a| a.get("data-asset-path"))
                .and_then(|p| p.as_str())
                .unwrap_or(src);
            out.push_str(&format!("![{}]({})\n", alt, export_src));
        }
        "horizontalRule" => {
            out.push_str("---\n");
        }
        _ => {
            render_inline_content(out, node);
            if !out.ends_with('\n') {
                out.push('\n');
            }
        }
    }
}

/// Every line of a quote carries the marker, blank ones included, so a second
/// paragraph, a list or a code block stays inside it when read back.
fn render_quote(out: &mut String, content: &[Value]) {
    let inner = block_pieces(content).concat();
    for line in inner.trim_end().lines() {
        if line.is_empty() {
            out.push_str(">\n");
        } else {
            out.push_str("> ");
            out.push_str(line);
            out.push('\n');
        }
    }
}

fn render_list_item(out: &mut String, item: &Value, indent: &str, ordered_index: Option<usize>) {
    let bullet = match ordered_index {
        Some(n) => format!("{}. ", n),
        None => "- ".to_string(),
    };
    // Under the marker's text, or markdown reads a list there as one beside this item.
    let nested = format!("{indent}{}", " ".repeat(bullet.len()));

    if let Some(content) = item.get("content").and_then(|c| c.as_array()) {
        for (i, child) in content.iter().enumerate() {
            let child_type = child.get("type").and_then(|t| t.as_str()).unwrap_or("");
            if i == 0 {
                out.push_str(indent);
                out.push_str(&bullet);
                render_inline_content(out, child);
                out.push('\n');
            } else {
                match child_type {
                    "bulletList" | "orderedList" | "taskList" => {
                        render_block(out, child, &nested);
                    }
                    _ => {
                        out.push_str(indent);
                        out.push_str(&" ".repeat(bullet.len()));
                        render_inline_content(out, child);
                        out.push('\n');
                    }
                }
            }
        }
    }
}

fn render_task_item(out: &mut String, item: &Value, indent: &str) {
    let checked = item
        .get("attrs")
        .and_then(|a| a.get("checked"))
        .and_then(|c| c.as_bool())
        .unwrap_or(false);
    let checkbox = if checked { "- [x] " } else { "- [ ] " };

    if let Some(content) = item.get("content").and_then(|c| c.as_array()) {
        for (i, child) in content.iter().enumerate() {
            let child_type = child.get("type").and_then(|t| t.as_str()).unwrap_or("");
            if i == 0 {
                out.push_str(indent);
                out.push_str(checkbox);
                render_inline_content(out, child);
                out.push('\n');
            } else {
                match child_type {
                    "bulletList" | "orderedList" | "taskList" => {
                        render_block(out, child, &format!("{indent}  "));
                    }
                    _ => {
                        out.push_str(indent);
                        out.push_str(&" ".repeat(checkbox.len()));
                        render_inline_content(out, child);
                        out.push('\n');
                    }
                }
            }
        }
    }
}

fn render_inline_content(out: &mut String, node: &Value) {
    render_inline_within(out, node, Within::Block);
}

/// Where inline text is written, which decides what in it markdown would read as syntax.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Within {
    Block,
    /// A table cell, where a `|` would end the cell.
    Cell,
}

fn render_inline_within(out: &mut String, node: &Value, within: Within) {
    let mut line_start = true;
    for child in node
        .get("content")
        .and_then(|c| c.as_array())
        .into_iter()
        .flatten()
    {
        render_inline(out, child, line_start, within);
        line_start = child.get("type").and_then(|t| t.as_str()) == Some("hardBreak");
    }
}

fn render_inline(out: &mut String, node: &Value, line_start: bool, within: Within) {
    let node_type = node.get("type").and_then(|t| t.as_str()).unwrap_or("");
    match node_type {
        "text" => {
            let text = node.get("text").and_then(|t| t.as_str()).unwrap_or("");
            let marks = node.get("marks").and_then(|m| m.as_array());
            render_marked_text(out, text, marks, line_start, within);
        }
        "hardBreak" => {
            out.push_str("  \n");
        }
        "pageLink" => {
            let mut link = crate::page_links::link_title(node).to_string();
            if let Some(label) = crate::page_links::link_label(node) {
                link.push('|');
                link.push_str(label);
            }
            if within == Within::Cell {
                link = link.replace('|', "\\|");
            }
            out.push_str(&format!("[[{link}]]"));
        }
        _ => {
            if let Some(text) = node.get("text").and_then(|t| t.as_str()) {
                out.push_str(text);
            }
        }
    }
}

/// `text` with a backslash before each character markdown would read as syntax where it is
/// written, so it reads back as typed. A character that is syntax only in some places, like `_`
/// inside a word, `<` before a space or `#` past the start of a line, stays as typed.
fn escaped(text: &str, line_start: bool, within: Within) -> String {
    let opens_a_block = if line_start {
        block_syntax_at(text)
    } else {
        None
    };
    let has_strike_pair = text.matches('~').count() > 1;
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = String::with_capacity(text.len() + 4);

    for (i, &(at, c)) in chars.iter().enumerate() {
        let prev = i.checked_sub(1).map(|p| chars[p].1);
        let next = chars.get(i + 1).map(|&(_, n)| n);
        let rest = &text[at + c.len_utf8()..];
        let is_syntax = match c {
            '\\' => next.is_none_or(|n| n.is_ascii_punctuation()),
            '*' | '`' => true,
            '~' => has_strike_pair,
            '_' => {
                !(prev.is_some_and(char::is_alphanumeric)
                    && next.is_some_and(char::is_alphanumeric))
            }
            '<' => next.is_some_and(|n| n.is_ascii_alphabetic() || matches!(n, '/' | '!' | '?')),
            ']' => next == Some('(') || (next == Some(':') && line_start && text.starts_with('[')),
            '&' => starts_an_entity(rest),
            '|' => within == Within::Cell,
            _ => false,
        };
        if is_syntax || opens_a_block == Some(at) {
            out.push('\\');
        }
        out.push(c);
    }

    out
}

/// Where a line opening with `text` would start a heading, quote, list, task or rule, as the byte
/// to escape.
fn block_syntax_at(text: &str) -> Option<usize> {
    let ends_marker = |rest: &str| rest.is_empty() || rest.starts_with([' ', '\t']);
    let hashes = text.bytes().take_while(|&b| b == b'#').count();
    let digits = text.bytes().take_while(u8::is_ascii_digit).count();
    let is_rule = |mark: char| !text.is_empty() && text.chars().all(|c| c == mark || c == ' ');

    if (1..=6).contains(&hashes) && ends_marker(&text[hashes..]) {
        return Some(0);
    }
    if text.starts_with('>') || is_rule('-') || is_rule('=') {
        return Some(0);
    }
    if (text.starts_with('-') || text.starts_with('+')) && ends_marker(&text[1..]) {
        return Some(0);
    }
    if ["[ ]", "[x]", "[X]"].iter().any(|t| text.starts_with(t)) && ends_marker(&text[3..]) {
        return Some(0);
    }
    let is_numbered = (1..=9).contains(&digits)
        && text[digits..].starts_with(['.', ')'])
        && ends_marker(&text[digits + 1..]);
    is_numbered.then_some(digits)
}

/// True when `rest`, following a `&`, would read as an HTML entity like `&amp;` or `&#38;`.
fn starts_an_entity(rest: &str) -> bool {
    let Some(end) = rest.find(';') else {
        return false;
    };
    let name = &rest[..end];
    let is_named = name.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && name.chars().all(|c| c.is_ascii_alphanumeric());
    let is_numbered = name
        .strip_prefix('#')
        .map(|n| n.strip_prefix(['x', 'X']).unwrap_or(n))
        .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_hexdigit()));

    is_named || is_numbered
}

fn render_marked_text(
    out: &mut String,
    text: &str,
    marks: Option<&Vec<Value>>,
    line_start: bool,
    within: Within,
) {
    let marks = match marks {
        Some(m) if !m.is_empty() => m,
        _ => {
            out.push_str(&escaped(text, line_start, within));
            return;
        }
    };

    let mut is_bold = false;
    let mut is_italic = false;
    let mut is_strike = false;
    let mut is_code = false;
    let mut link_href: Option<&str> = None;

    for mark in marks {
        match mark.get("type").and_then(|t| t.as_str()).unwrap_or("") {
            "bold" => is_bold = true,
            "italic" => is_italic = true,
            "strike" => is_strike = true,
            "code" => is_code = true,
            "underline" => {} // No markdown equivalent — render as plain text
            "link" => {
                link_href = mark
                    .get("attrs")
                    .and_then(|a| a.get("href"))
                    .and_then(|h| h.as_str());
            }
            _ => {}
        }
    }

    // Code mark takes precedence — no nested formatting inside code spans
    if is_code {
        out.push('`');
        out.push_str(text);
        out.push('`');
        return;
    }

    let mut prefix = String::new();
    let mut suffix = String::new();

    if is_bold {
        prefix.push_str("**");
        suffix.insert_str(0, "**");
    }
    if is_italic {
        prefix.push('*');
        suffix.insert(0, '*');
    }
    if is_strike {
        prefix.push_str("~~");
        suffix.insert_str(0, "~~");
    }

    let opens_line = line_start && prefix.is_empty() && link_href.is_none();
    let text = escaped(text, opens_line, within);
    if let Some(href) = link_href {
        out.push('[');
        out.push_str(&prefix);
        out.push_str(&text);
        out.push_str(&suffix);
        out.push_str("](");
        out.push_str(href);
        out.push(')');
    } else {
        out.push_str(&prefix);
        out.push_str(&text);
        out.push_str(&suffix);
    }
}

#[cfg(test)]
#[path = "markdown_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "markdown_conformance_tests.rs"]
mod conformance_tests;
