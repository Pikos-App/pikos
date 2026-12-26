use super::*;
use serde_json::json;

#[test]
fn simple_paragraph() {
    let doc = json!({
        "type": "doc",
        "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Hello world" }] }
        ]
    });
    assert_eq!(prosemirror_to_markdown(&doc), "Hello world\n");
}

#[test]
fn heading_and_paragraph() {
    let doc = json!({
        "type": "doc",
        "content": [
            { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Title" }] },
            { "type": "paragraph", "content": [{ "type": "text", "text": "Body text." }] }
        ]
    });
    assert_eq!(prosemirror_to_markdown(&doc), "## Title\n\nBody text.\n");
}

#[test]
fn bold_and_italic() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "paragraph",
            "content": [{
                "type": "text",
                "text": "bold",
                "marks": [{ "type": "bold" }]
            }, {
                "type": "text",
                "text": " and "
            }, {
                "type": "text",
                "text": "italic",
                "marks": [{ "type": "italic" }]
            }]
        }]
    });
    assert_eq!(prosemirror_to_markdown(&doc), "**bold** and *italic*\n");
}

#[test]
fn task_list() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "taskList",
            "content": [
                { "type": "taskItem", "attrs": { "checked": true }, "content": [
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Done" }] }
                ]},
                { "type": "taskItem", "attrs": { "checked": false }, "content": [
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Todo" }] }
                ]}
            ]
        }]
    });
    assert_eq!(prosemirror_to_markdown(&doc), "- [x] Done\n- [ ] Todo\n");
}

#[test]
fn link_with_bold() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "paragraph",
            "content": [{
                "type": "text",
                "text": "click here",
                "marks": [
                    { "type": "bold" },
                    { "type": "link", "attrs": { "href": "https://example.com" } }
                ]
            }]
        }]
    });
    assert_eq!(
        prosemirror_to_markdown(&doc),
        "[**click here**](https://example.com)\n"
    );
}

#[test]
fn code_block() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "codeBlock",
            "attrs": { "language": "rust" },
            "content": [{ "type": "text", "text": "fn main() {}" }]
        }]
    });
    assert_eq!(
        prosemirror_to_markdown(&doc),
        "```rust\nfn main() {}\n```\n"
    );
}

#[test]
fn table() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "table",
            "content": [
                { "type": "tableRow", "content": [
                    { "type": "tableHeader", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Name" }] }] },
                    { "type": "tableHeader", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Value" }] }] }
                ]},
                { "type": "tableRow", "content": [
                    { "type": "tableCell", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "A" }] }] },
                    { "type": "tableCell", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "1" }] }] }
                ]}
            ]
        }]
    });
    assert_eq!(
        prosemirror_to_markdown(&doc),
        "| Name | Value |\n| --- | --- |\n| A | 1 |\n"
    );
}

#[test]
fn image_node() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "image",
            "attrs": {
                "src": "http://asset.localhost/path/to/image.png",
                "alt": "screenshot",
                "data-asset-path": "/tmp/test-assets/abc123.png"
            }
        }]
    });
    assert_eq!(
        prosemirror_to_markdown(&doc),
        "![screenshot](/tmp/test-assets/abc123.png)\n"
    );
}

#[test]
fn image_without_asset_path() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "image",
            "attrs": {
                "src": "https://example.com/photo.jpg",
                "alt": "remote"
            }
        }]
    });
    assert_eq!(
        prosemirror_to_markdown(&doc),
        "![remote](https://example.com/photo.jpg)\n"
    );
}

#[test]
fn empty_doc() {
    let doc = json!({ "type": "doc", "content": [] });
    assert_eq!(prosemirror_to_markdown(&doc), "");
}

#[test]
fn an_empty_paragraph_is_one_blank_line_past_the_separator() {
    let doc = json!({
        "type": "doc",
        "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "A" }] },
            { "type": "paragraph" },
            { "type": "paragraph", "content": [{ "type": "text", "text": "B" }] }
        ]
    });
    assert_eq!(prosemirror_to_markdown(&doc), "A\n\n\nB\n");
}

#[test]
fn consecutive_empty_paragraphs_scale_blank_lines_one_for_one() {
    let doc = json!({
        "type": "doc",
        "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "A" }] },
            { "type": "paragraph" },
            { "type": "paragraph" },
            { "type": "paragraph", "content": [{ "type": "text", "text": "B" }] }
        ]
    });
    assert_eq!(prosemirror_to_markdown(&doc), "A\n\n\n\nB\n");
}

// qa: EXP-11:2
#[test]
fn a_quote_marks_every_line_of_every_block() {
    let doc = json!({
        "type": "doc",
        "content": [{
            "type": "blockquote",
            "content": [
                { "type": "paragraph", "content": [{ "type": "text", "text": "one" }] },
                { "type": "bulletList", "content": [
                    { "type": "listItem", "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": "a" }] }
                    ]},
                    { "type": "listItem", "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": "b" }] }
                    ]}
                ]},
                { "type": "codeBlock", "content": [{ "type": "text", "text": "x\ny" }] }
            ]
        }]
    });
    assert_eq!(
        prosemirror_to_markdown(&doc),
        "> one\n>\n> - a\n> - b\n>\n> ```\n> x\n> y\n> ```\n"
    );
}

// qa: EXP-11:2
#[test]
fn back_to_back_lists_take_turns_with_the_marker_so_they_stay_apart() {
    let item = |text: &str| {
        json!({ "type": "listItem", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": text }] }
        ]})
    };
    let task = |text: &str| {
        json!({ "type": "taskItem", "attrs": { "checked": false }, "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": text }] }
        ]})
    };
    let doc = json!({
        "type": "doc",
        "content": [
            { "type": "bulletList", "content": [item("a")] },
            { "type": "paragraph" },
            { "type": "taskList", "content": [task("b")] },
            { "type": "bulletList", "content": [item("c")] },
            { "type": "paragraph", "content": [{ "type": "text", "text": "then" }] },
            { "type": "orderedList", "content": [item("d")] },
            { "type": "orderedList", "content": [item("e")] }
        ]
    });
    assert_eq!(
        prosemirror_to_markdown(&doc),
        "- a\n\n\n* [ ] b\n\n- c\n\nthen\n\n1. d\n\n1) e\n"
    );
}

fn paragraph_of(inline: Value) -> Value {
    json!({ "type": "paragraph", "attrs": { "indent": 0 }, "content": inline })
}

fn read_back(block: &Value) -> Value {
    let markdown = prosemirror_to_markdown(&json!({ "type": "doc", "content": [block] }));
    crate::markdown_import::markdown_to_prosemirror(&markdown).unwrap()["content"][0].clone()
}

const READS_AS_SYNTAX: &[&str] = &[
    "2 * 3 * 4",
    "_private_ note",
    "`not code`",
    "~~not struck~~",
    "# not a heading",
    "###### nor this",
    "> not a quote",
    "- not a list",
    "+ not a list",
    "1. not a list",
    "3) not a list",
    "<b>not html</b>",
    "[not](a link)",
    "![not](an image)",
    "&amp; stays as typed",
    "back\\*slash",
    "a trailing backslash\\",
];

#[test]
fn text_that_reads_as_markdown_syntax_is_escaped_and_reads_back_as_typed() {
    for text in READS_AS_SYNTAX {
        let block = paragraph_of(json!([{ "type": "text", "text": text }]));

        assert_eq!(
            read_back(&block),
            block,
            "{text:?} as {:?}",
            prosemirror_to_markdown(&json!({ "type": "doc", "content": [block] }))
        );
    }
}

#[test]
fn syntax_at_the_start_of_a_line_after_a_hard_break_is_escaped() {
    for text in [
        "# not a heading",
        "---",
        "===",
        "- not a list",
        "> not a quote",
    ] {
        let block = paragraph_of(json!([
            { "type": "text", "text": "first line" },
            { "type": "hardBreak" },
            { "type": "text", "text": text },
        ]));

        assert_eq!(read_back(&block), block, "{text:?}");
    }
}

#[test]
fn text_inside_a_list_item_or_heading_reads_back_as_typed() {
    let item = json!({ "type": "bulletList", "attrs": { "tight": true }, "content": [
        { "type": "listItem", "content": [paragraph_of(json!([{ "type": "text", "text": "# not a heading" }]))] },
    ]});
    let heading = json!({ "type": "heading", "attrs": { "indent": 0, "level": 2 }, "content": [
        { "type": "text", "text": "Notes on *nix_tools" },
    ]});

    assert_eq!(read_back(&item), item);
    assert_eq!(read_back(&heading), heading);
}

#[test]
fn ordinary_text_is_written_as_it_is() {
    for text in [
        "snake_case_name",
        "x < y and y > z",
        "C:\\Users\\me",
        "a | b",
        "Q&A at 3pm",
        "[[Trip]] next week",
        "2024-12-19 - 2024-12-20",
    ] {
        let doc = json!({ "type": "doc", "content": [paragraph_of(json!([{ "type": "text", "text": text }]))] });

        assert_eq!(prosemirror_to_markdown(&doc), format!("{text}\n"));
    }
}

#[test]
fn a_pipe_in_a_table_cell_is_escaped() {
    let cell = |kind: &str, text: &str| {
        json!({ "type": kind, "attrs": { "colspan": 1, "rowspan": 1, "colwidth": null },
                "content": [paragraph_of(json!([{ "type": "text", "text": text }]))] })
    };
    let doc = json!({ "type": "doc", "content": [{ "type": "table", "content": [
        { "type": "tableRow", "content": [cell("tableHeader", "a | b"), cell("tableHeader", "c")] },
        { "type": "tableRow", "content": [cell("tableCell", "1"), cell("tableCell", "2")] },
    ]}]});

    assert_eq!(
        prosemirror_to_markdown(&doc),
        "| a \\| b | c |\n| --- | --- |\n| 1 | 2 |\n"
    );
}

#[test]
fn a_page_link_in_a_table_cell_keeps_the_table_and_reads_back() {
    let link = |title: &str, label: Value| json!({ "type": "pageLink", "attrs": { "pageId": "p1", "title": title, "label": label } });
    let cell = |kind: &str, inline: Value| {
        json!({ "type": kind, "attrs": { "colspan": 1, "rowspan": 1, "colwidth": null },
                "content": [paragraph_of(json!([inline]))] })
    };
    let text = |text: &str| json!({ "type": "text", "text": text });
    let doc = json!({ "type": "doc", "content": [{ "type": "table", "content": [
        { "type": "tableRow", "content": [cell("tableHeader", text("Plan")), cell("tableHeader", text("Cost"))] },
        { "type": "tableRow", "content": [cell("tableCell", link("Trip", json!("the trip"))), cell("tableCell", text("2"))] },
        { "type": "tableRow", "content": [cell("tableCell", link("Food | drink", Value::Null)), cell("tableCell", text("3"))] },
    ]}]});

    let markdown = prosemirror_to_markdown(&doc);
    assert_eq!(
        markdown,
        "| Plan | Cost |\n| --- | --- |\n| [[Trip\\|the trip]] | 2 |\n| [[Food \\| drink]] | 3 |\n"
    );

    let mut back = crate::markdown_import::markdown_to_prosemirror(&markdown).unwrap();
    crate::page_links::resolve_wikilinks(&mut back, &mut |title| {
        (title == "Trip").then(|| "p1".to_string())
    });
    let row = &back["content"][0]["content"][1]["content"];
    assert_eq!(row.as_array().unwrap().len(), 2);
    assert_eq!(
        row[0]["content"][0]["content"][0],
        link("Trip", json!("the trip"))
    );
}

#[test]
fn code_keeps_its_text_unescaped() {
    let doc = json!({ "type": "doc", "content": [
        { "type": "codeBlock", "attrs": { "language": null }, "content": [{ "type": "text", "text": "a * b # c" }] },
        paragraph_of(json!([{ "type": "text", "text": "x_*y", "marks": [{ "type": "code" }] }])),
    ]});

    assert_eq!(
        prosemirror_to_markdown(&doc),
        "```\na * b # c\n```\n\n`x_*y`\n"
    );
}
