use super::*;
use crate::markdown::prosemirror_to_markdown;

fn stored(markdown: &str) -> String {
    markdown_to_prosemirror(markdown).unwrap().to_string()
}

fn edit(body: &str, edits: &[BodyEdit]) -> Result<EditedBody, Unplaced> {
    edit_body(body, edits, &|_| None, &mut |_| None)
}

fn replace(old: &str, new: &str) -> BodyEdit {
    BodyEdit::Replace {
        old: old.into(),
        new: new.into(),
    }
}

fn markdown_of(body: &str) -> String {
    prosemirror_to_markdown(&serde_json::from_str(body).unwrap())
}

fn blocks_of(body: &str) -> Vec<String> {
    StoredBody::read(body)
        .unwrap()
        .blocks
        .iter()
        .map(|b| b.get().to_string())
        .collect()
}

/// The indexes of the blocks that differ, for bodies with as many blocks.
fn changed_blocks(before: &str, after: &str) -> Vec<usize> {
    let (before, after) = (blocks_of(before), blocks_of(after));
    assert_eq!(before.len(), after.len());

    (0..before.len())
        .filter(|&i| before[i] != after[i])
        .collect()
}

fn image(width: Option<u64>) -> Value {
    json!({ "type": "image", "attrs": {
        "src": "asset://a.png", "alt": "plan", "title": null, "width": width, "height": null,
        "data-asset-path": null
    }})
}

/// A page of `blocks`, given as stored JSON text.
fn body(blocks: &[String]) -> String {
    format!(r#"{{"type":"doc","content":[{}]}}"#, blocks.join(","))
}

fn markdown_blocks(markdown: &str) -> Vec<String> {
    blocks_of(&stored(markdown))
}

#[test]
fn a_one_word_fix_changes_only_its_paragraph() {
    let before = stored("# Plan\n\nCall Sam tomorow about the lease.\n\nThen the bank.");

    let after = edit(&before, &[replace("tomorow", "tomorrow")]).unwrap();

    assert_eq!(
        markdown_of(&after.content),
        "# Plan\n\nCall Sam tomorrow about the lease.\n\nThen the bank.\n"
    );
    assert_eq!(changed_blocks(&before, &after.content), vec![1]);
}

#[test]
fn ticking_a_checklist_item_checks_it() {
    let before = stored("- [ ] milk\n- [ ] eggs\n- [ ] bread");

    let after = edit(&before, &[replace("- [ ] eggs", "- [x] eggs")]).unwrap();

    let doc: Value = serde_json::from_str(&after.content).unwrap();
    let checked: Vec<bool> = doc["content"][0]["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["attrs"]["checked"].as_bool().unwrap())
        .collect();
    assert_eq!(checked, vec![false, true, false]);
}

#[test]
fn an_edit_spanning_two_blocks_rebuilds_both_as_one() {
    let before = stored("One.\n\nTwo.\n\nThree.");

    let after = edit(&before, &[replace("One.\n\nTwo.", "One and two.")]).unwrap();

    assert_eq!(markdown_of(&after.content), "One and two.\n\nThree.\n");
    assert_eq!(blocks_of(&after.content)[1], blocks_of(&before)[2]);
}

#[test]
fn several_edits_apply_in_order() {
    let before = stored("- [ ] milk\n- [ ] eggs\n\nNotes here.");

    let after = edit(
        &before,
        &[
            replace("- [ ] milk", "- [x] milk"),
            replace("- [x] milk", "- [x] oat milk"),
            replace("Notes here.", "Notes here.\n\nAnd more."),
            BodyEdit::Append("Done.".into()),
        ],
    )
    .unwrap();

    assert_eq!(
        markdown_of(&after.content),
        "- [x] oat milk\n- [ ] eggs\n\nNotes here.\n\nAnd more.\n\nDone.\n"
    );
}

#[test]
fn when_one_edit_fails_none_apply() {
    let before = stored("Alpha.\n\nBeta.");

    let err = edit(
        &before,
        &[replace("Alpha", "Gamma"), replace("Delta", "Epsilon")],
    )
    .unwrap_err();

    assert!(err.0.starts_with("edit 2 of 2: "), "{}", err.0);
    assert!(err.0.ends_with("nothing was changed"), "{}", err.0);
}

#[test]
fn text_not_on_the_page_names_the_closest_line() {
    let before = stored("# Plan\n\n- [ ] Call Sam about the lease\n- [ ] Pay rent");

    let err = edit(&before, &[replace("- [ ] Call Sam about the lese", "x")]).unwrap_err();

    assert_eq!(
        err.0,
        r#""- [ ] Call Sam about the lese" isn't on the page; the closest line is 3: "- [ ] Call Sam about the lease". Read the page again and copy the text exactly"#
    );
}

#[test]
fn lines_on_the_page_but_joined_another_way_say_so() {
    let before = stored("First.\n\nSecond.");

    let err = edit(&before, &[replace("First.\nSecond.", "x")]).unwrap_err();

    assert!(err.0.contains("not joined that way"), "{}", err.0);
    assert!(!err.0.contains("isn't on the page"), "{}", err.0);
}

#[test]
fn an_edit_to_a_numbered_list_keeps_the_lists_nested_in_it() {
    let before = stored("1. one\n   - sub a\n     1. deep\n2. two");

    let edited = edit(&before, &[replace("2. two", "2. TWO")]).unwrap();

    let markdown = prosemirror_to_markdown(&serde_json::from_str(&edited.content).unwrap());
    assert_eq!(markdown, "1. one\n   - sub a\n     1. deep\n2. TWO\n");
}

#[test]
fn text_on_the_page_more_than_once_names_each_line() {
    let before = stored("- [ ] call\n\nSome text.\n\n- [ ] call");

    let err = edit(&before, &[replace("- [ ] call", "- [x] call")]).unwrap_err();

    assert_eq!(
        err.0,
        r#""- [ ] call" appears 2 times, on lines 1 and 5; include more of the text around it so it matches once"#
    );
}

#[test]
fn a_repeated_heading_is_edited_by_its_path() {
    let before =
        stored("## Dec 18\n\n### Decisions\n\nShip.\n\n## Dec 17\n\n### Decisions\n\nWait.");

    let after = edit(
        &before,
        &[BodyEdit::Section {
            section: "Dec 17 > Decisions".into(),
            new: "Ship too.".into(),
        }],
    )
    .unwrap();

    assert_eq!(
        markdown_of(&after.content),
        "## Dec 18\n\n### Decisions\n\nShip.\n\n## Dec 17\n\n### Decisions\n\nShip too.\n"
    );
}

#[test]
fn an_image_and_a_table_elsewhere_stay_identical() {
    let mut blocks = markdown_blocks("Intro.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nOutro.");
    blocks.insert(1, image(Some(320)).to_string());
    let before = body(&blocks);

    let after = edit(&before, &[replace("Outro.", "The end.")]).unwrap();

    let after_blocks = blocks_of(&after.content);
    assert_eq!(after_blocks[1], blocks[1]);
    assert_eq!(after_blocks[2], blocks[2]);
    assert_eq!(changed_blocks(&before, &after.content), vec![3]);
}

#[test]
fn an_edit_reaching_a_sized_image_is_refused() {
    let mut blocks = markdown_blocks("Intro.");
    blocks.push(image(Some(320)).to_string());
    let before = body(&blocks);

    let err = edit(
        &before,
        &[replace("Intro.\n\n![plan]", "Intro.\n\n![chart]")],
    )
    .unwrap_err();

    assert!(err.0.contains("an image's size"), "{}", err.0);
}

#[test]
fn an_edit_reaching_underlined_text_is_refused_naming_the_underline() {
    let underlined = json!({ "type": "paragraph", "attrs": { "indent": 0 }, "content": [
        { "type": "text", "text": "Read " },
        { "type": "text", "text": "this", "marks": [{ "type": "underline" }] },
    ]});
    let before = body(&[underlined.to_string()]);

    let err = edit(&before, &[replace("Read", "Skim")]).unwrap_err();

    assert_eq!(
        err.0,
        "can't edit there without losing formatting: underlining doesn't survive markdown. \
         Change that part in the Pikos app, or edit text outside it"
    );
}

#[test]
fn a_one_line_edit_on_a_long_page_rebuilds_exactly_one_block() {
    let before = stored(&long_page(60));
    let markdown = markdown_of(&before);

    let after = edit(
        &before,
        &[replace("Paragraph 31 says", "Paragraph 31 now says")],
    )
    .unwrap();

    assert_eq!(changed_blocks(&before, &after.content).len(), 1);
    assert_eq!(
        markdown_of(&after.content),
        markdown.replace("Paragraph 31 says", "Paragraph 31 now says")
    );
}

#[test]
fn adjacent_lists_match_the_markers_the_page_shows() {
    let before = stored("- a\n\n* b\n\nText.");
    assert_eq!(markdown_of(&before), "- a\n\n* b\n\nText.\n");

    let after = edit(&before, &[replace("* b", "* c")]).unwrap();

    assert_eq!(markdown_of(&after.content), "- a\n\n* c\n\nText.\n");
    assert_eq!(changed_blocks(&before, &after.content), vec![1]);
}

#[test]
fn blank_lines_around_an_edit_stay() {
    let before = stored("a\n\n\n\nb\n\n\nc");

    let after = edit(&before, &[replace("b", "B")]).unwrap();

    assert_eq!(markdown_of(&after.content), "a\n\n\n\nB\n\n\nc\n");
    assert_eq!(changed_blocks(&before, &after.content).len(), 1);
}

#[test]
fn deleting_a_block_with_its_blank_line_removes_it() {
    let before = stored("a\n\nb\n\nc");

    let after = edit(&before, &[replace("b\n\n", "")]).unwrap();

    assert_eq!(markdown_of(&after.content), "a\n\nc\n");
}

#[test]
fn append_lands_before_the_closing_empty_paragraph() {
    let before = stored("Text.");

    let after = edit(&before, &[BodyEdit::Append("More.".into())]).unwrap();

    assert_eq!(markdown_of(&after.content), "Text.\n\nMore.\n");
    let blocks = blocks_of(&after.content);
    assert_eq!(blocks.len(), 2);
    assert_eq!(blocks[1], blocks_of(&stored("More."))[0]);
}

#[test]
fn an_appended_item_joins_the_list_the_page_ends_on() {
    let before = stored("Shopping:\n\n- [ ] milk\n\nErrands:\n\n- bank");

    let bullets = edit(
        &before,
        &[BodyEdit::Append("- post office\n- pharmacy".into())],
    )
    .unwrap();
    let ticked = edit(
        &stored("- [ ] milk"),
        &[BodyEdit::Append("- [ ] eggs\n\nThen home.".into())],
    )
    .unwrap();

    assert_eq!(
        markdown_of(&bullets.content),
        "Shopping:\n\n- [ ] milk\n\nErrands:\n\n- bank\n- post office\n- pharmacy\n"
    );
    assert_eq!(
        markdown_of(&ticked.content),
        "- [ ] milk\n- [ ] eggs\n\nThen home.\n"
    );
}

#[test]
fn an_appended_item_of_another_kind_starts_its_own_list() {
    let before = stored("- [ ] milk");

    let after = edit(&before, &[BodyEdit::Append("- note".into())]).unwrap();

    assert_eq!(markdown_of(&after.content), "- [ ] milk\n\n* note\n");
}

#[test]
fn append_to_an_empty_page_writes_its_text() {
    let after = edit(r#"{"type":"doc"}"#, &[BodyEdit::Append("Hello.".into())]).unwrap();

    assert_eq!(markdown_of(&after.content), "Hello.\n");
}

#[test]
fn the_excerpt_shows_the_edited_lines_with_one_either_side() {
    let before = stored("# Plan\n\nOne.\n\nTwo.\n\nThree.\n\nFour.");

    let after = edit(
        &before,
        &[replace("Two.", "Deux."), replace("Four.", "Quatre.")],
    )
    .unwrap();

    assert_eq!(after.excerpt, "4\t\n5\tDeux.\n6\t\n...\n8\t\n9\tQuatre.");
}

#[test]
fn an_edit_matches_a_link_by_its_targets_current_title_and_keeps_it() {
    let link = json!({ "type": "paragraph", "attrs": { "indent": 0 }, "content": [
        { "type": "text", "text": "See " },
        { "type": "pageLink", "attrs": { "label": null, "pageId": "trip", "title": "Old name" } },
    ]});
    let before = body(&[link.to_string()]);
    let title_of = |id: &str| (id == "trip").then(|| "Trip".to_string());
    let mut asked = Vec::new();

    let after = edit_body(
        &before,
        &[replace("See [[Trip]]", "See [[Trip]] and [[Budget]]")],
        &title_of,
        &mut |title| {
            asked.push(title.to_string());
            (title == "Budget").then(|| "budget".to_string())
        },
    )
    .unwrap();

    let doc: Value = serde_json::from_str(&after.content).unwrap();
    let targets: Vec<&str> = doc["content"][0]["content"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|n| n["attrs"]["pageId"].as_str())
        .collect();
    assert_eq!(targets, vec!["trip", "budget"]);
    assert_eq!(asked, vec!["Budget"]);
}

#[test]
fn an_edit_that_changes_nothing_keeps_the_body() {
    let before = stored("Same.\n\nText.");

    let after = edit(&before, &[replace("Same.", "Same.")]).unwrap();

    assert_eq!(after.content, before);
    assert_eq!(after.excerpt, "");
}

/// A page of `sections` headings, each over a checklist, a paragraph and a list.
fn long_page(sections: usize) -> String {
    (0..sections)
        .map(|i| {
            format!(
                "## Section {i}\n\n- [ ] task {i}\n- [x] done {i}\n\n\
                 Paragraph {i} says **something** with a [link](https://pikos.app).\n\n\
                 - bullet {i}\n- another {i}"
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Run with `cargo test -p pikos-core --release -- --ignored --nocapture edit_timing`.
#[test]
#[ignore = "prints timings; never gates"]
fn edit_timing_on_a_two_thousand_block_page() {
    let before = stored(&long_page(500));
    let blocks = blocks_of(&before).len();
    let doc: Value = serde_json::from_str(&before).unwrap();
    let runs = 20;

    let started = std::time::Instant::now();
    for _ in 0..runs {
        let _ = prosemirror_to_markdown(&doc);
    }
    let render = started.elapsed() / runs;
    let started = std::time::Instant::now();
    for _ in 0..runs {
        let _ = edit(
            &before,
            &[replace("Paragraph 250 says", "Paragraph 250 now says")],
        )
        .unwrap();
    }
    let one_edit = started.elapsed() / runs;

    eprintln!("{blocks} blocks: render {render:?}, one edit {one_edit:?}");
}

#[test]
fn a_paragraph_with_literal_markdown_characters_takes_an_edit() {
    let text = json!({ "type": "paragraph", "attrs": { "indent": 0 }, "content": [
        { "type": "text", "text": "2 * 3 * 4 for _private_ use" },
    ]});
    let before = body(&[text.to_string()]);
    assert_eq!(
        markdown_of(&before),
        "2 \\* 3 \\* 4 for \\_private\\_ use\n"
    );

    let after = edit(&before, &[replace("\\_private\\_ use", "\\_shared\\_ use")]).unwrap();

    let doc: Value = serde_json::from_str(&after.content).unwrap();
    assert_eq!(
        doc["content"][0]["content"][0]["text"],
        "2 * 3 * 4 for _shared_ use"
    );
}
