//! Editing one section of a page body, the blocks under a heading, without touching the rest.
//!
//! A section runs from its heading to the next heading of the same or a higher level. Every block
//! outside the edit is carried over as the stored JSON text, never parsed and encoded again, so the
//! edit changes only the bytes it meant to and anything an encoder round trip could reshape stays as
//! the editor wrote it.

use std::collections::BTreeMap;

use serde_json::value::RawValue;
use serde_json::Value;

use crate::text::extract_text_value;

/// Where an edit lands. A heading is named by its text, matched ignoring case and any leading `#`s,
/// so a heading copied out of the page's markdown matches too.
#[derive(Debug, Clone, PartialEq)]
pub enum SectionEdit {
    /// After the page's last block.
    Append,
    /// After the last block of the heading's section.
    AppendTo(String),
    /// Straight after the heading.
    InsertAfter(String),
    /// In place of everything in the heading's section but the heading.
    Replace(String),
}

/// Why an edit could not be placed, worded for whoever asked for it.
#[derive(Debug, PartialEq)]
pub struct Unplaced(pub String);

pub(crate) struct Section {
    pub(crate) heading: usize,
    pub(crate) end: usize,
}

pub fn edit_section(
    stored: &str,
    edit: &SectionEdit,
    blocks: &[Value],
) -> Result<String, Unplaced> {
    let body = StoredBody::read(stored)?;
    let parsed = body.parsed()?;

    let (from, to) = match edit {
        SectionEdit::Append => (parsed.len(), parsed.len()),
        SectionEdit::AppendTo(name) => {
            let section = find_section(&parsed, name)?;
            (section.end, section.end)
        }
        SectionEdit::InsertAfter(name) => {
            let section = find_section(&parsed, name)?;
            (section.heading + 1, section.heading + 1)
        }
        SectionEdit::Replace(name) => {
            let section = find_section(&parsed, name)?;
            (section.heading + 1, section.end)
        }
    };

    let inserted: Vec<String> = blocks.iter().map(Value::to_string).collect();
    let content = body.blocks[..from]
        .iter()
        .map(|block| block.get())
        .chain(inserted.iter().map(String::as_str))
        .chain(body.blocks[to..].iter().map(|block| block.get()));

    Ok(body.with_blocks(content))
}

/// A stored body split into its blocks, each still the stored JSON text, and its other fields.
pub(crate) struct StoredBody<'a> {
    fields: BTreeMap<String, &'a RawValue>,
    pub(crate) blocks: Vec<&'a RawValue>,
}

impl<'a> StoredBody<'a> {
    pub(crate) fn read(stored: &'a str) -> Result<Self, Unplaced> {
        let fields: BTreeMap<String, &RawValue> =
            serde_json::from_str(stored).map_err(not_a_document("not a JSON object"))?;
        let blocks: Vec<&RawValue> = match fields.get("content") {
            Some(raw) => serde_json::from_str(raw.get())
                .map_err(not_a_document("its content isn't a list"))?,
            None => Vec::new(),
        };

        Ok(Self { fields, blocks })
    }

    pub(crate) fn parsed(&self) -> Result<Vec<Value>, Unplaced> {
        self.blocks
            .iter()
            .map(|block| serde_json::from_str(block.get()))
            .collect::<Result<_, _>>()
            .map_err(not_a_document("a block doesn't read"))
    }

    /// The body with `blocks` as its content and every other field as stored.
    pub(crate) fn with_blocks<'b>(&self, blocks: impl Iterator<Item = &'b str>) -> String {
        let content = blocks.collect::<Vec<_>>().join(",");
        let mut members: Vec<String> = self
            .fields
            .iter()
            .filter(|(key, _)| key.as_str() != "content")
            .map(|(key, raw)| format!("{}:{}", Value::from(key.as_str()), raw.get()))
            .collect();
        members.push(format!("\"content\":[{content}]"));

        format!("{{{}}}", members.join(","))
    }
}

/// serde's message can quote the body, so only where it broke is said.
fn not_a_document(what: &'static str) -> impl Fn(serde_json::Error) -> Unplaced {
    move |e| {
        Unplaced(format!(
            "the page's stored body is not a document: {what} ({:?} at {}:{})",
            e.classify(),
            e.line(),
            e.column()
        ))
    }
}

fn heading_level(block: &Value) -> Option<u64> {
    let is_heading = block.get("type").and_then(Value::as_str) == Some("heading");

    is_heading.then(|| block["attrs"]["level"].as_u64().unwrap_or(1))
}

fn heading_key(text: &str) -> String {
    text.trim().trim_start_matches('#').trim().to_lowercase()
}

/// A heading in a page, with the heading whose section holds it.
struct Heading {
    block: usize,
    level: u64,
    text: String,
    parent: Option<usize>,
}

fn headings_of(blocks: &[Value]) -> Vec<Heading> {
    let mut headings: Vec<Heading> = Vec::new();
    let mut open: Vec<usize> = Vec::new();
    for (block, value) in blocks.iter().enumerate() {
        let Some(level) = heading_level(value) else {
            continue;
        };

        while open.last().is_some_and(|&h| headings[h].level >= level) {
            open.pop();
        }
        headings.push(Heading {
            block,
            level,
            text: extract_text_value(value).trim().to_string(),
            parent: open.last().copied(),
        });
        open.push(headings.len() - 1);
    }

    headings
}

/// The headings from the outermost section down to `at`, itself last.
fn lineage(headings: &[Heading], at: usize) -> Vec<&Heading> {
    let mut chain = vec![&headings[at]];
    while let Some(parent) = chain.last().and_then(|h| h.parent) {
        chain.push(&headings[parent]);
    }
    chain.reverse();

    chain
}

fn path_of(headings: &[Heading], at: usize) -> String {
    lineage(headings, at)
        .iter()
        .map(|h| h.text.as_str())
        .collect::<Vec<_>>()
        .join(" > ")
}

/// True when `at` is named by `path`: its own text last, and the rest naming headings that hold
/// it, outermost first, any of the levels between left out.
fn is_named_by(headings: &[Heading], at: usize, path: &[String]) -> bool {
    let Some((own, outer)) = path.split_last() else {
        return false;
    };
    let chain = lineage(headings, at);
    let Some((this, holders)) = chain.split_last() else {
        return false;
    };
    if heading_key(&this.text) != *own {
        return false;
    }

    let mut holders = holders.iter();
    outer
        .iter()
        .all(|name| holders.any(|h| heading_key(&h.text) == *name))
}

fn is_whole_path(headings: &[Heading], at: usize, path: &[String]) -> bool {
    let keys: Vec<String> = lineage(headings, at)
        .iter()
        .map(|h| heading_key(&h.text))
        .collect();

    keys == path
}

fn as_markdown(heading: &Heading) -> String {
    format!(
        "\"{} {}\"",
        "#".repeat(heading.level as usize),
        heading.text
    )
}

/// A heading named by its text, or, where the text repeats, by a path like `Dec 18 > Decisions`.
/// Among several a path names, the one it names whole wins, so every path the errors list
/// reaches its heading.
pub(crate) fn find_section(blocks: &[Value], name: &str) -> Result<Section, Unplaced> {
    let headings = headings_of(blocks);
    if headings.is_empty() {
        return Err(Unplaced(format!(
            "no heading \"{name}\": the page has no headings"
        )));
    }

    let whole = vec![heading_key(name)];
    let path: Vec<String> = name.split('>').map(heading_key).collect();
    let named_by = |path: &[String]| -> Vec<usize> {
        (0..headings.len())
            .filter(|&h| is_named_by(&headings, h, path))
            .collect()
    };
    let (path, mut matches) = match named_by(&whole) {
        found if found.is_empty() && path.len() > 1 => {
            let found = named_by(&path);
            (path, found)
        }
        found => (whole, found),
    };
    if matches.len() > 1 {
        let exact: Vec<usize> = matches
            .iter()
            .copied()
            .filter(|&h| is_whole_path(&headings, h, &path))
            .collect();
        if exact.len() == 1 {
            matches = exact;
        }
    }

    match matches.as_slice() {
        [] => Err(Unplaced(format!(
            "no heading \"{name}\"; the page's headings are {}",
            listed(&headings)
        ))),
        &[at] => {
            let heading = &headings[at];
            let end = headings[at + 1..]
                .iter()
                .find(|h| h.level <= heading.level)
                .map_or(blocks.len(), |h| h.block);
            Ok(Section {
                heading: heading.block,
                end,
            })
        }
        many => {
            let paths: Vec<String> = many.iter().map(|&h| path_of(&headings, h)).collect();
            let has_distinct_paths =
                (1..paths.len()).all(|i| !paths[..i].iter().any(|p| p == &paths[i]));
            let way_out = if has_distinct_paths {
                format!("name one by its path, like \"{}\"", paths[0])
            } else {
                "rename one".to_string()
            };
            let quoted: Vec<String> = paths.iter().map(|p| format!("\"{p}\"")).collect();
            Err(Unplaced(format!(
                "\"{name}\" matches {} headings: {}; {way_out}",
                many.len(),
                quoted.join(", ")
            )))
        }
    }
}

/// Every heading as markdown, or by its path where its text repeats.
fn listed(headings: &[Heading]) -> String {
    headings
        .iter()
        .enumerate()
        .map(|(at, h)| {
            let key = heading_key(&h.text);
            let repeats = headings
                .iter()
                .filter(|other| heading_key(&other.text) == key)
                .count()
                > 1;
            if repeats {
                format!("\"{}\"", path_of(headings, at))
            } else {
                as_markdown(h)
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
#[path = "body_section_tests.rs"]
mod tests;
