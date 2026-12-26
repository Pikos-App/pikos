//! Editing a page body through its markdown, the form an agent reads it in, while every block the
//! edit doesn't reach stays as the editor stored it.
//!
//! Each top-level block is rendered on its own, so where it sits in the page's markdown is known.
//! An edit finds its text there, and only the blocks the text spans are rebuilt from markdown and
//! spliced in. A spanned block that wouldn't come back from markdown as stored refuses the edit,
//! because rebuilding it would drop what markdown can't hold, like an image's size or an indent.

use std::collections::{BTreeSet, HashMap};

use serde_json::value::RawValue;
use serde_json::{json, Value};

use crate::body_section::{find_section, StoredBody, Unplaced};
use crate::markdown::{block_pieces, is_empty_paragraph};
use crate::markdown_import::{markdown_to_prosemirror, Refused};
use crate::page_links::{link_target, link_title, refresh_link_titles, resolve_wikilinks, visit};

/// One change to a page's text.
#[derive(Debug, Clone, PartialEq)]
pub enum BodyEdit {
    /// `old` must appear exactly once in the page's markdown.
    Replace { old: String, new: String },
    /// Everything under a heading, named by its text or by a path like `Dec 18 > Decisions`.
    Section { section: String, new: String },
    /// Markdown added after the page's last block. Items of the kind its last list holds join it.
    Append(String),
}

#[derive(Debug, PartialEq)]
pub struct EditedBody {
    /// The body to store.
    pub content: String,
    /// The edited lines of the page's markdown with a line either side, each numbered.
    pub excerpt: String,
}

/// Applies `edits` in order to the stored body, all of them or none.
///
/// The markdown matched against is the page as `prosemirror_to_markdown` renders it once each
/// link carries its target's current title, which `title_of` gives by page id. A `[[title]]` the
/// edit writes links to a page a rebuilt block already linked under that title, else to the page
/// `link_to` names, else stays text.
pub fn edit_body(
    stored: &str,
    edits: &[BodyEdit],
    title_of: &impl Fn(&str) -> Option<String>,
    link_to: &mut impl FnMut(&str) -> Option<String>,
) -> Result<EditedBody, Unplaced> {
    let body = StoredBody::read(stored)?;
    let mut page = Page::read(&body, title_of)?;
    let mut changes = Changes::default();
    let mut rendered = page.rendered();

    for (n, edit) in edits.iter().enumerate() {
        page.apply(edit, &rendered, link_to)
            .map_err(|Unplaced(why)| {
                let is_one_of_several = edits.len() > 1;
                Unplaced(if is_one_of_several {
                    format!(
                        "edit {} of {}: {why}; nothing was changed",
                        n + 1,
                        edits.len()
                    )
                } else {
                    why
                })
            })?;
        let after = page.rendered();
        changes.record(rendered.text.trim_end(), after.text.trim_end());
        rendered = after;
    }

    let is_unchanged =
        page.stored.len() == body.blocks.len() && page.stored.iter().all(Option::is_some);
    if is_unchanged {
        return Ok(EditedBody {
            content: stored.to_string(),
            excerpt: String::new(),
        });
    }

    let rebuilt: Vec<String> = page
        .stored
        .iter()
        .zip(&page.values)
        .map(|(stored, value)| match stored {
            Some(raw) => raw.get().to_string(),
            None => value.to_string(),
        })
        .collect();

    Ok(EditedBody {
        content: body.with_blocks(rebuilt.iter().map(String::as_str)),
        excerpt: changes.excerpt(rendered.text.trim_end()),
    })
}

/// The page's blocks, each as it renders and, until it is rebuilt, as stored.
struct Page<'a> {
    /// Each block with its links' titles refreshed.
    values: Vec<Value>,
    /// Each block's stored JSON text, none once it is rebuilt.
    stored: Vec<Option<&'a RawValue>>,
}

/// The page's markdown before its trailing blank lines are trimmed, with where each block's piece
/// of it starts.
struct Rendered {
    text: String,
    starts: Vec<usize>,
}

impl<'a> Page<'a> {
    fn read(
        body: &StoredBody<'a>,
        title_of: &impl Fn(&str) -> Option<String>,
    ) -> Result<Self, Unplaced> {
        let mut values = body.parsed()?;
        for (value, raw) in values.iter_mut().zip(&body.blocks) {
            let has_links = raw.get().contains("\"pageLink\"");
            if has_links {
                refresh_link_titles(value, title_of);
            }
        }
        let stored = body.blocks.iter().copied().map(Some).collect();

        Ok(Self { values, stored })
    }

    fn rendered(&self) -> Rendered {
        let pieces = block_pieces(&self.values);
        let mut starts = Vec::with_capacity(pieces.len());
        let mut text = String::new();
        for piece in &pieces {
            starts.push(text.len());
            text.push_str(piece);
        }

        Rendered { text, starts }
    }

    fn apply(
        &mut self,
        edit: &BodyEdit,
        rendered: &Rendered,
        link_to: &mut impl FnMut(&str) -> Option<String>,
    ) -> Result<(), Unplaced> {
        match edit {
            BodyEdit::Replace { old, new } => self.replace(old, new, rendered, link_to),
            BodyEdit::Section { section, new } => {
                let section = find_section(&self.values, section)?;
                let range = section.heading + 1..section.end;
                let own = own_links(&self.values[range.clone()]);
                let blocks = blocks_from_markdown(new, &own, link_to).map_err(not_markdown)?;
                self.splice(range, blocks);
                Ok(())
            }
            BodyEdit::Append(new) => {
                // After the last block with anything in it, so the trailing empty paragraph the
                // editor keeps stays last.
                let at = self
                    .values
                    .iter()
                    .rposition(|v| !is_empty_paragraph(v))
                    .map_or(0, |i| i + 1);
                let mut blocks =
                    blocks_from_markdown(new, &HashMap::new(), link_to).map_err(not_markdown)?;
                let joins_last_list = at > 0
                    && blocks.first().is_some_and(|first| {
                        is_list(first) && first["type"] == self.values[at - 1]["type"]
                    });
                if !joins_last_list {
                    self.splice(at..at, blocks);
                    return Ok(());
                }

                let mut list = self.values[at - 1].clone();
                if let (Some(items), Value::Array(added)) = (
                    list["content"].as_array_mut(),
                    blocks.remove(0)["content"].take(),
                ) {
                    items.extend(added);
                }
                blocks.insert(0, list);
                self.splice(at - 1..at, blocks);
                Ok(())
            }
        }
    }

    fn replace(
        &mut self,
        old: &str,
        new: &str,
        rendered: &Rendered,
        link_to: &mut impl FnMut(&str) -> Option<String>,
    ) -> Result<(), Unplaced> {
        if old.is_empty() {
            return Err(Unplaced(
                "old is empty; give the text to replace, or use append to add to the end"
                    .to_string(),
            ));
        }

        let markdown = visible(&rendered.text);
        let at = match occurrences(&markdown, old).as_slice() {
            [] => return Err(not_found(&markdown, old)),
            &[at] => at,
            many => return Err(found_many(&markdown, old, many)),
        };
        let end = at + old.len();
        let first = rendered.starts.partition_point(|&start| start <= at) - 1;
        let last = rendered.starts.partition_point(|&start| start < end) - 1;
        let from = rendered.starts[first];
        let to = rendered
            .starts
            .get(last + 1)
            .copied()
            .unwrap_or(rendered.text.len());
        let spanned = &self.values[first..=last];
        let own = own_links(spanned);

        let original = &rendered.text[from..to];
        let read_back =
            blocks_from_markdown(original, &own, &mut |_| None).map_err(|Refused(why)| {
                Unplaced(format!(
                    "can't edit there: that part of the page doesn't read back from markdown \
                     ({why}). Change it in the Pikos app, or edit text outside it"
                ))
            })?;
        if let Some(lost) = lost_in(spanned, &read_back) {
            return Err(Unplaced(format!(
                "can't edit there without losing formatting: {lost} doesn't survive markdown. \
                 Change that part in the Pikos app, or edit text outside it"
            )));
        }

        let edited = format!(
            "{}{new}{}",
            &rendered.text[from..at],
            &rendered.text[end.min(to)..to]
        );
        let blocks = blocks_from_markdown(&edited, &own, link_to).map_err(not_markdown)?;
        self.splice(first..last + 1, blocks);
        Ok(())
    }

    /// Puts `rebuilt` in place of the blocks in `range`. A rebuilt block at either end that matches
    /// the one it replaces keeps the stored one, so text an edit only brushed stays as stored.
    fn splice(&mut self, range: std::ops::Range<usize>, rebuilt: Vec<Value>) {
        let replaced = &self.values[range.clone()];
        let matches = |old: usize, new: usize| differs(&replaced[old], &rebuilt[new]).is_none();
        let most = replaced.len().min(rebuilt.len());
        let front = (0..most).take_while(|&i| matches(i, i)).count();
        let back = (0..most - front)
            .take_while(|&i| matches(replaced.len() - 1 - i, rebuilt.len() - 1 - i))
            .count();

        let mut stored: Vec<Option<&'a RawValue>> = vec![None; rebuilt.len()];
        let mut values = rebuilt;
        for i in 0..front {
            stored[i] = self.stored[range.start + i];
            values[i] = self.values[range.start + i].clone();
        }
        for i in 0..back {
            let (old, new) = (range.end - 1 - i, values.len() - 1 - i);
            stored[new] = self.stored[old];
            values[new] = self.values[old].clone();
        }
        self.values.splice(range.clone(), values);
        self.stored.splice(range, stored);
    }
}

fn is_list(block: &Value) -> bool {
    matches!(
        block["type"].as_str(),
        Some("bulletList" | "orderedList" | "taskList")
    )
}

/// `prosemirror_to_markdown`'s trim of the joined pieces.
fn visible(joined: &str) -> String {
    let trimmed = joined.trim_end();
    if trimmed.is_empty() {
        String::new()
    } else {
        format!("{trimmed}\n")
    }
}

fn empty_paragraph() -> Value {
    json!({ "type": "paragraph", "attrs": { "indent": 0 } })
}

/// The blocks markdown made of pieces of a page reads back as: the inverse of `block_pieces`.
///
/// The importer counts the blank lines between blocks, but not those before the first or after
/// the last, and it closes a document on a paragraph. Here the blank lines at either end are the
/// empty paragraphs they render from, and no closing paragraph is added.
fn blocks_from_markdown(
    markdown: &str,
    own: &HashMap<String, String>,
    link_to: &mut impl FnMut(&str) -> Option<String>,
) -> Result<Vec<Value>, Refused> {
    let is_blank = markdown.trim().is_empty();
    if is_blank {
        return Ok(vec![empty_paragraph(); markdown.matches('\n').count()]);
    }

    let leading = markdown.len() - markdown.trim_start_matches('\n').len();
    let trailing = markdown.len() - markdown.trim_end_matches('\n').len();
    let mut doc = markdown_to_prosemirror(markdown)?;
    resolve_wikilinks(&mut doc, &mut |title| {
        own.get(&title.to_lowercase())
            .cloned()
            .or_else(|| link_to(title))
    });
    let Value::Array(mut content) = doc["content"].take() else {
        return Ok(Vec::new());
    };
    if content.last().is_some_and(is_empty_paragraph) {
        content.pop();
    }

    // A block's own line ending and the separator after it come before any empty paragraph.
    let trailing_empty = trailing.saturating_sub(2);
    let mut blocks = vec![empty_paragraph(); leading];
    blocks.extend(content);
    blocks.extend(std::iter::repeat_with(empty_paragraph).take(trailing_empty));

    Ok(blocks)
}

/// The pages `blocks` link to, by the title each link shows in markdown, lowercased.
fn own_links(blocks: &[Value]) -> HashMap<String, String> {
    let mut links = HashMap::new();
    for block in blocks {
        visit(block, &mut |node| {
            if let Some(id) = link_target(node) {
                links.insert(link_title(node).to_lowercase(), id.to_string());
            }
        });
    }

    links
}

fn not_markdown(Refused(why): Refused) -> Unplaced {
    Unplaced(format!("the new text can't go in a Pikos page: {why}"))
}

/// Every place `needle` starts, overlapping ones included, since either would be a match.
fn occurrences(haystack: &str, needle: &str) -> Vec<usize> {
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(at) = haystack[from..].find(needle).map(|i| from + i) {
        found.push(at);
        let step = haystack[at..].chars().next().map_or(1, char::len_utf8);
        from = at + step;
    }

    found
}

fn line_of(markdown: &str, at: usize) -> usize {
    markdown[..at].matches('\n').count() + 1
}

fn quoted(text: &str) -> String {
    const MOST: usize = 60;
    let line = text.trim();
    match line.char_indices().nth(MOST) {
        Some((cut, _)) => format!("\"{}…\"", &line[..cut]),
        None => format!("\"{line}\""),
    }
}

fn not_found(markdown: &str, old: &str) -> Unplaced {
    let lines: Vec<&str> = old.lines().filter(|l| !l.trim().is_empty()).collect();
    let missing = lines.iter().find(|line| !markdown.contains(*line)).copied();
    if missing.is_none() && lines.len() > 1 {
        return Unplaced(format!(
            "each line of {} is on the page, but not joined that way. Check the blank lines between \
             paragraphs and the two spaces that end a line before a line break",
            quoted(old)
        ));
    }
    let probe = missing.or(lines.first().copied()).unwrap_or(old);
    let closest = markdown
        .lines()
        .enumerate()
        .filter(|(_, line)| !line.trim().is_empty())
        .map(|(i, line)| (likeness(probe, line), i, line))
        .max_by(|a, b| a.0.total_cmp(&b.0).then(b.1.cmp(&a.1)));

    let hint = match closest {
        Some((_, i, line)) => format!("the closest line is {}: {}", i + 1, quoted(line)),
        None => "the page is empty".to_string(),
    };
    Unplaced(format!(
        "{} isn't on the page; {hint}. Read the page again and copy the text exactly",
        quoted(probe)
    ))
}

fn found_many(markdown: &str, old: &str, at: &[usize]) -> Unplaced {
    let mut lines: Vec<String> = at
        .iter()
        .map(|&i| line_of(markdown, i).to_string())
        .collect();
    lines.dedup();
    let listed = match lines.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        _ => lines.join(""),
    };
    let on = if lines.len() == 1 { "line" } else { "lines" };
    Unplaced(format!(
        "{} appears {} times, on {on} {listed}; include more of the text around it so it \
         matches once",
        quoted(old),
        at.len()
    ))
}

/// How alike two lines read, from 0 to 1: the share of character pairs they have in common.
fn likeness(a: &str, b: &str) -> f64 {
    let pairs = |s: &str| -> Vec<(char, char)> {
        let chars: Vec<char> = s.to_lowercase().chars().collect();
        chars.windows(2).map(|w| (w[0], w[1])).collect()
    };
    let (a, mut b) = (pairs(a), pairs(b));
    let total = a.len() + b.len();
    if total == 0 {
        return 0.0;
    }

    let mut shared = 0;
    for pair in &a {
        if let Some(i) = b.iter().position(|p| p == pair) {
            b.swap_remove(i);
            shared += 1;
        }
    }

    (2 * shared) as f64 / total as f64
}

const READS_AS_FORMATTING: &str =
    "text that markdown reads as formatting (a literal *, _, # or the like)";

/// What markdown would lose of `stored`, read back as `rebuilt`, in words; none when it loses
/// nothing. A kind of mark or node gone anywhere is named first, since a lost mark also reshapes
/// the text around it.
fn lost_in(stored: &[Value], rebuilt: &[Value]) -> Option<String> {
    let is_same = stored.len() == rebuilt.len()
        && stored
            .iter()
            .zip(rebuilt)
            .all(|(s, r)| differs(s, r).is_none());
    if is_same {
        return None;
    }

    let (stored_marks, stored_nodes) = kinds(stored);
    let (rebuilt_marks, rebuilt_nodes) = kinds(rebuilt);
    if let Some(mark) = stored_marks.difference(&rebuilt_marks).next() {
        return Some(mark_words(mark));
    }
    if let Some(node) = stored_nodes.difference(&rebuilt_nodes).next() {
        return Some(format!("a {node}"));
    }
    if stored.len() != rebuilt.len() {
        return Some(READS_AS_FORMATTING.to_string());
    }

    stored.iter().zip(rebuilt).find_map(|(s, r)| differs(s, r))
}

/// The kinds of mark and of node anywhere in `blocks`.
fn kinds(blocks: &[Value]) -> (BTreeSet<String>, BTreeSet<String>) {
    let (mut marks, mut nodes) = (BTreeSet::new(), BTreeSet::new());
    for block in blocks {
        visit(block, &mut |node| {
            if let Some(kind) = node["type"].as_str() {
                nodes.insert(kind.to_string());
            }
            for mark in node["marks"].as_array().into_iter().flatten() {
                if let Some(kind) = mark["type"].as_str() {
                    marks.insert(kind.to_string());
                }
            }
        });
    }

    (marks, nodes)
}

fn mark_words(mark: &str) -> String {
    match mark {
        "underline" => "underlining".to_string(),
        "highlight" => "highlighting".to_string(),
        "textStyle" => "a text colour".to_string(),
        other => format!("{other} formatting"),
    }
}

/// The first way `rebuilt` differs from `stored`, in words. An attribute that is null matches
/// one that is absent, as the editor reads them.
fn differs(stored: &Value, rebuilt: &Value) -> Option<String> {
    let node = stored["type"].as_str().unwrap_or("block");
    if stored["type"] != rebuilt["type"] {
        let is_markdown_node = matches!(
            node,
            "paragraph"
                | "heading"
                | "bulletList"
                | "orderedList"
                | "taskList"
                | "listItem"
                | "taskItem"
                | "codeBlock"
                | "blockquote"
                | "text"
                | "hardBreak"
                | "pageLink"
        );
        return Some(if is_markdown_node {
            READS_AS_FORMATTING.to_string()
        } else {
            format!("a {node}")
        });
    }
    if let Some(attr) = differing_attr(&stored["attrs"], &rebuilt["attrs"]) {
        return Some(attr_words(node, &attr));
    }
    if let Some(lost) = differing_marks(&stored["marks"], &rebuilt["marks"]) {
        return Some(lost);
    }
    if stored["text"] != rebuilt["text"] {
        return Some(READS_AS_FORMATTING.to_string());
    }

    let none = Vec::new();
    let stored_children = stored["content"].as_array().unwrap_or(&none);
    let rebuilt_children = rebuilt["content"].as_array().unwrap_or(&none);
    if stored_children.len() != rebuilt_children.len() {
        return Some(READS_AS_FORMATTING.to_string());
    }

    stored_children
        .iter()
        .zip(rebuilt_children)
        .find_map(|(s, r)| differs(s, r))
}

fn differing_attr(stored: &Value, rebuilt: &Value) -> Option<String> {
    let none = serde_json::Map::new();
    let stored = stored.as_object().unwrap_or(&none);
    let rebuilt = rebuilt.as_object().unwrap_or(&none);
    let value = |attrs: &serde_json::Map<String, Value>, key: &str| {
        attrs.get(key).cloned().unwrap_or(Value::Null)
    };

    stored
        .keys()
        .chain(rebuilt.keys())
        .find(|key| value(stored, key) != value(rebuilt, key))
        .cloned()
}

fn attr_words(node: &str, attr: &str) -> String {
    match attr {
        "indent" => "an indent".to_string(),
        "width" | "height" => "an image's size".to_string(),
        "colwidth" | "colspan" | "rowspan" => "a table's cell sizes".to_string(),
        "tight" => "a list's spacing".to_string(),
        "start" => "a list's numbering".to_string(),
        "language" => "a code block's language".to_string(),
        _ => format!("a {node}'s {attr}"),
    }
}

fn differing_marks(stored: &Value, rebuilt: &Value) -> Option<String> {
    let none = Vec::new();
    let stored = stored.as_array().unwrap_or(&none);
    let rebuilt = rebuilt.as_array().unwrap_or(&none);
    let kind = |mark: &Value| mark["type"].as_str().unwrap_or("").to_string();

    if let Some(lost) = stored
        .iter()
        .find(|m| !rebuilt.iter().any(|r| kind(r) == kind(m)))
    {
        return Some(mark_words(&kind(lost)));
    }
    if rebuilt.len() != stored.len() {
        return Some(READS_AS_FORMATTING.to_string());
    }
    let has_changed_mark = stored.iter().any(|m| {
        rebuilt
            .iter()
            .find(|r| kind(r) == kind(m))
            .is_some_and(|r| differing_attr(&m["attrs"], &r["attrs"]).is_some())
    });
    has_changed_mark.then(|| "a link's settings".to_string())
}

/// The lines each edit changed, as ranges of the page's current markdown, kept current as later
/// edits move them.
#[derive(Default)]
struct Changes {
    ranges: Vec<(usize, usize)>,
}

impl Changes {
    fn record(&mut self, before: &str, after: &str) {
        let old: Vec<&str> = before.lines().collect();
        let new: Vec<&str> = after.lines().collect();
        let same_start = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
        let room = old.len().min(new.len()) - same_start;
        let same_end = old
            .iter()
            .rev()
            .zip(new.iter().rev())
            .take(room)
            .take_while(|(a, b)| a == b)
            .count();
        let (start, old_end, new_end) = (same_start, old.len() - same_end, new.len() - same_end);
        let is_unchanged = start == old_end && start == new_end;
        if is_unchanged {
            return;
        }

        let (mut from, mut to) = (start, new_end);
        let mut moved = Vec::with_capacity(self.ranges.len());
        for (a, b) in self.ranges.drain(..) {
            if a >= old_end && a > start {
                moved.push((a + new_end - old_end, b + new_end - old_end));
            } else if b < start || (b == start && a < start) {
                moved.push((a, b));
            } else {
                from = from.min(a);
                to = to.max(if b > old_end {
                    b + new_end - old_end
                } else {
                    new_end
                });
            }
        }
        moved.push((from, to));
        self.ranges = moved;
    }

    fn excerpt(&self, markdown: &str) -> String {
        let lines: Vec<&str> = markdown.lines().collect();
        let mut shown: Vec<(usize, usize)> = self
            .ranges
            .iter()
            .map(|&(a, b)| (a.saturating_sub(1), (b + 1).min(lines.len())))
            .collect();
        shown.sort_unstable();
        let mut merged: Vec<(usize, usize)> = Vec::new();
        for (a, b) in shown {
            match merged.last_mut() {
                Some(last) if a <= last.1 => last.1 = last.1.max(b),
                _ => merged.push((a, b)),
            }
        }

        merged
            .iter()
            .map(|&(a, b)| {
                (a..b)
                    .map(|i| format!("{}\t{}", i + 1, lines[i]))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .filter(|hunk| !hunk.is_empty())
            .collect::<Vec<_>>()
            .join("\n...\n")
    }
}

#[cfg(test)]
#[path = "body_edit_tests.rs"]
mod tests;
