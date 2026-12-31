//! How people write a date, a time or a repeat, rewritten into the forms the parser reads.
//!
//! The table is `packages/core/src/nlp/quickAddPhrases.json`, which the TypeScript parser loads
//! too, and `quickAddPhrases.ts` beside it documents what an entry may hold.

use std::sync::OnceLock;

use fancy_regex::Regex;
use serde::Deserialize;
use std::collections::HashMap;

use super::text::{compile, group, replace_all_with};

const TABLE: &str = include_str!("../../../../../packages/core/src/nlp/quickAddPhrases.json");

#[derive(Deserialize)]
struct Table {
    parts: HashMap<String, String>,
    words: Vec<Phrase>,
    phrases: Vec<Phrase>,
    clock: Vec<Phrase>,
}

#[derive(Deserialize)]
struct Phrase {
    find: String,
    to: Option<String>,
    when: Option<String>,
}

struct CompiledPhrase {
    find: Regex,
    to: Option<String>,
    when: Option<Regex>,
}

struct Stages {
    words: Vec<CompiledPhrase>,
    phrases: Vec<CompiledPhrase>,
    clock: Vec<CompiledPhrase>,
}

#[derive(Clone, Copy)]
pub enum Stage {
    Words,
    Phrases,
    Clock,
}

/// What a phrase was, and what it became.
#[derive(Debug)]
pub struct Rewrite {
    pub from: String,
    pub to: String,
}

fn stages() -> &'static Stages {
    static STAGES: OnceLock<Stages> = OnceLock::new();
    STAGES.get_or_init(|| {
        let table: Table =
            serde_json::from_str(TABLE).expect("quickAddPhrases.json matches this crate's types");
        let compile_stage = |phrases: &[Phrase]| {
            phrases
                .iter()
                .map(|phrase| CompiledPhrase {
                    find: compile(&expand(&phrase.find, &table.parts)),
                    to: phrase.to.clone(),
                    when: phrase
                        .when
                        .as_ref()
                        .map(|when| compile(&expand(when, &table.parts))),
                })
                .collect()
        };

        Stages {
            words: compile_stage(&table.words),
            phrases: compile_stage(&table.phrases),
            clock: compile_stage(&table.clock),
        }
    })
}

fn expand(source: &str, parts: &HashMap<String, String>) -> String {
    let mut expanded = source.to_string();
    loop {
        let previous = expanded.clone();
        for (name, part) in parts {
            expanded = expanded.replace(&format!("{{{name}}}"), part);
        }
        if expanded == previous {
            return expanded;
        }
    }
}

/// Control characters only, so no later rule can match inside it.
fn kept_placeholder(index: usize) -> String {
    format!("\u{2}{}\u{2}", "\u{3}".repeat(index + 1))
}

/// Applies one stage, adding what it changed to `rewrites` for `restore`. `line` is what was typed,
/// which `when` is tested on because an earlier stage may have hidden the word.
pub fn rewrite(text: &str, stage: Stage, line: &str, rewrites: &mut Vec<Rewrite>) -> String {
    let stages = stages();
    let phrases = match stage {
        Stage::Words => &stages.words,
        Stage::Phrases => &stages.phrases,
        Stage::Clock => &stages.clock,
    };

    let mut out = text.to_string();
    for phrase in phrases {
        let applies = phrase
            .when
            .as_ref()
            .is_none_or(|when| when.is_match(line).unwrap_or(false));
        if !applies {
            continue;
        }

        out = replace_all_with(&out, &phrase.find, |captures| {
            let from = group(captures, 0).unwrap_or_default();
            let to = match &phrase.to {
                None => kept_placeholder(rewrites.len()),
                Some(template) => fill(template, |index| group(captures, index)),
            };
            rewrites.push(Rewrite {
                from: from.trim().to_string(),
                to: to.trim().to_string(),
            });
            to
        });
    }

    out
}

/// `$1`-style references, one digit each, with an unmatched group left empty.
fn fill<'t>(template: &str, group: impl Fn(usize) -> Option<&'t str>) -> String {
    let mut out = String::with_capacity(template.len());
    let mut chars = template.chars().peekable();
    while let Some(char) = chars.next() {
        let reference = (char == '$')
            .then(|| chars.peek().and_then(|next| next.to_digit(10)))
            .flatten();
        match reference {
            Some(index) => {
                chars.next();
                out.push_str(group(index as usize).unwrap_or_default());
            }
            None => out.push(char),
        }
    }

    out
}

/// Puts back the tag and folder names `rewrite` kept, so a word inside one ("#weekend-trip") is
/// never read as a date. A kept number or link after a "#" isn't a name and stays hidden.
pub fn restore_names(text: &str, rewrites: &[Rewrite]) -> String {
    static KEPT: OnceLock<Regex> = OnceLock::new();
    let kept = KEPT.get_or_init(|| compile("(?<=[#~])\u{2}(\u{3}+)\u{2}"));

    replace_all_with(text, kept, |captures| {
        let run = group(captures, 1).unwrap_or_default().len();
        let name = rewrites.get(run - 1).map_or("", |rewrite| &rewrite.from);
        let is_name = !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        let restored = if is_name {
            name
        } else {
            group(captures, 0).unwrap_or_default()
        };
        restored.to_string()
    })
}

/// Puts back, as typed, every rewritten phrase the parser didn't take, so a title never shows words
/// the person didn't write.
pub fn restore(text: &str, rewrites: &[Rewrite]) -> String {
    let mut out = text.to_string();
    for rewrite in rewrites.iter().rev() {
        if let Some(at) = whole_word_index(&out, &rewrite.to) {
            out.replace_range(at..at + rewrite.to.len(), &rewrite.from);
        }
    }

    out
}

fn whole_word_index(text: &str, phrase: &str) -> Option<usize> {
    let is_word = |char: Option<char>| char.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    text.match_indices(phrase).map(|(at, _)| at).find(|&at| {
        !is_word(text[..at].chars().next_back())
            && !is_word(text[at + phrase.len()..].chars().next())
    })
}
