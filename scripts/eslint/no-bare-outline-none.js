/**
 * Flags a class string that removes the focus outline (`outline-none`, `focus:outline-none`,
 * `focus-visible:outline-none`) without a focus style in its place, since a control whose outline
 * is removed and replaced by nothing is invisible to the keyboard.
 *
 * A replacement is any `focus:`, `focus-visible:` or `focus-within:` class other than the outline
 * one, like the app's `focus-visible:ring-2 focus-visible:ring-ring`. The check is per string, so
 * the replacement goes in the same literal as the removal. A text field inside `<input>` or
 * `<textarea>` passes, since its caret shows where focus is.
 */
const OUTLINE_REMOVAL = /(?:^|\s)(?:focus(?:-visible)?:)?outline-none(?=\s|$)/;
const FOCUS_REPLACEMENT =
  /(?:^|\s)(?:focus|focus-visible|focus-within):(?!outline-none(?:\s|$))\S+/;
const TEXT_FIELDS = new Set(["input", "textarea"]);

function isInsideTextField(context, node) {
  const element = context.sourceCode
    .getAncestors(node)
    .findLast((a) => a.type === "JSXOpeningElement" || a.type === "JSXElement");
  const opening = element?.type === "JSXElement" ? element.openingElement : element;
  const name = opening?.name.type === "JSXIdentifier" ? opening.name.name : null;

  return name !== null && TEXT_FIELDS.has(name);
}

const rule = {
  meta: {
    messages: {
      bareOutlineNone:
        "This removes the focus outline with nothing in its place, so the keyboard can't see where it is. Add `focus-visible:ring-2 focus-visible:ring-ring` to the same string, or another focus style.",
    },
    schema: [],
    type: "problem",
  },
  create(context) {
    function check(node, text) {
      const removesOutline = OUTLINE_REMOVAL.test(text);
      const hasReplacement = FOCUS_REPLACEMENT.test(text);

      if (!removesOutline || hasReplacement) return;
      if (isInsideTextField(context, node)) return;

      context.report({ messageId: "bareOutlineNone", node });
    }

    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateLiteral(node) {
        check(node, node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(" "));
      },
    };
  },
};

export default rule;
