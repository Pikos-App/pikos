/**
 * Flags date text an e2e spec types whose date depends on the day the test runs: a relative day
 * ("tomorrow", "next week", "in 3 days", "tonight") or a weekday name, which lands outside the week,
 * month or year a test looks at on some days, and a month-day with no year, which Quick Add moves
 * to next year once it has passed. The rules behind it are under Testing time in
 * `docs/time-handling.md`.
 *
 * Typed text is a string or template literal passed to `quickAdd`, `fill`, `type`,
 * `pressSequentially` or `insertText`; only a template's literal parts are read, but an
 * interpolation after a month-day and a comma passes as its year. A weekday after
 * "every" names a repeat, not a day, and passes. So does any text in a test that pins the clock
 * with `clock.install`, `clock.setFixedTime` or `clock.setSystemTime`, in its own body, an
 * enclosing `describe`, or a file-level `beforeEach`.
 */

const WEEKDAY =
  "(?:mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const ORDINAL = "(?:st|nd|rd|th)?";
const RANGE_TAIL = `\\s*(?:-|–|to|through|thru)\\s*(?:${MONTH}\\.?\\s+)?\\d{1,2}${ORDINAL}`;
const INTERPOLATION = "{}";
const YEAR_AFTER = `(?!\\d|(?:${RANGE_TAIL})?(?:,?\\s*\\d{4}\\b|,\\s*\\{\\}))`;

const REPEAT_DAYS = new RegExp(
  `\\b(?:every|each)\\s+(?:other\\s+)?${WEEKDAY}(?:\\s*(?:,|/|&|\\band\\b)\\s*${WEEKDAY})*\\b`,
  "gi"
);

const RELATIVE_DAY = new RegExp(
  [
    "\\b(?:day\\s+after\\s+)?(?:tomorrow|tmrw|tmr|yesterday|tonight)\\b",
    "\\b(?:next|last|this)\\s+(?:week|weekend|month|year)\\b",
    `\\b(?:next|last|this|coming)\\s+${WEEKDAY}\\b`,
    "\\b(?:today|this)\\s+(?:morning|afternoon|evening|night)\\b",
    "\\b(?:in|within)\\s+\\d+\\s*(?:d|days?|w|wks?|weeks?|months?|years?)\\b",
    "\\b\\d+\\s+(?:days?|weeks?|months?)\\s+(?:from\\s+now|ago)\\b",
    `\\b${WEEKDAY}\\b`,
  ].join("|"),
  "gi"
);

const MONTH_DAY = new RegExp(
  [
    `\\b${MONTH}\\.?\\s+\\d{1,2}${ORDINAL}\\b${YEAR_AFTER}`,
    `\\b\\d{1,2}${ORDINAL}\\s+${MONTH}\\b${YEAR_AFTER}`,
    "(?<![\\d/])\\b\\d{1,2}/\\d{1,2}\\b(?!/\\d)",
    `\\b(?:on|by)\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)\\b`,
  ].join("|"),
  "gi"
);

const TYPING_METHODS = new Set(["fill", "insertText", "pressSequentially", "type"]);
const CLOCK_PINS = new Set(["install", "setFixedTime", "setSystemTime"]);
const FUNCTION_TYPES = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
]);

function calleeName(callee) {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
    return callee.property.name;
  }
  return null;
}

/** The arguments of a call that hold text typed into the app. */
function typedArguments(node) {
  const name = calleeName(node.callee);
  if (name === null) return [];
  if (/^quickAdd/i.test(name)) return node.arguments;
  const isTypingMethod = node.callee.type === "MemberExpression" && TYPING_METHODS.has(name);
  return isTypingMethod ? node.arguments.slice(0, 1) : [];
}

/** A template's interpolations become a mark that joins no word, and that counts as the year
 *  after a month-day and a comma ("Mar 10, ${year}"). */
function literalText(node) {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") {
    return node.quasis.map((q) => q.value.cooked).join(INTERPOLATION);
  }
  return null;
}

function isClockPin(node) {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return false;
  const { object, property } = node.callee;
  return (
    property.type === "Identifier" &&
    CLOCK_PINS.has(property.name) &&
    object.type === "MemberExpression" &&
    object.property.type === "Identifier" &&
    object.property.name === "clock"
  );
}

/** Calls `visit` on every node under `root`, stopping early once it returns true. */
function some(root, visit) {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (visit(node)) return true;
    for (const key of Object.keys(node)) {
      if (key === "parent") continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === "string") stack.push(child);
      } else if (value && typeof value.type === "string") {
        stack.push(value);
      }
    }
  }
  return false;
}

function isFileLevelPin(statement) {
  const call = statement.type === "ExpressionStatement" ? statement.expression : null;
  const isBeforeEach = call?.type === "CallExpression" && calleeName(call.callee) === "beforeEach";
  return isBeforeEach && some(call, isClockPin);
}

function firstMatch(pattern, text) {
  pattern.lastIndex = 0;
  return pattern.exec(text)?.[0] ?? null;
}

const rule = {
  meta: {
    messages: {
      noYear:
        '"{{phrase}}" has no year, so Quick Add moves it to next year once that day or time has passed, which it has on some days the test runs. Spell out the year: `typedDate(page, offset)` in e2e/fixtures gives one, like "Dec 20, 2026".',
      relativeDay:
        '"{{phrase}}" names a different date depending on the day the test runs, so on some days it lands outside the week, month or year the test looks at. Type an absolute date from `typedDate(page, offset)` in e2e/fixtures, or pin the clock with `page.clock.install` in a @mock-only test.',
    },
    schema: [],
    type: "problem",
  },
  create(context) {
    const pinnedFunctions = new WeakMap();
    let fileIsPinned = null;

    function pinsTheClock(fn) {
      if (!pinnedFunctions.has(fn)) pinnedFunctions.set(fn, some(fn.body, isClockPin));
      return pinnedFunctions.get(fn);
    }

    function isPinned(node) {
      fileIsPinned ??= context.sourceCode.ast.body.some(isFileLevelPin);
      if (fileIsPinned) return true;
      return context.sourceCode
        .getAncestors(node)
        .some((a) => FUNCTION_TYPES.has(a.type) && pinsTheClock(a));
    }

    function check(arg) {
      const text = literalText(arg);
      if (text === null) return;

      const relative = firstMatch(RELATIVE_DAY, text.replace(REPEAT_DAYS, " "));
      const noYear = relative === null ? firstMatch(MONTH_DAY, text) : null;
      const phrase = relative ?? noYear;
      if (phrase === null || isPinned(arg)) return;

      context.report({
        data: { phrase },
        messageId: relative === null ? "noYear" : "relativeDay",
        node: arg,
      });
    }

    return {
      CallExpression(node) {
        for (const arg of typedArguments(node)) check(arg);
      },
    };
  },
};

export default rule;
