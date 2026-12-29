// Find in an open page, one rule for every editor: what counts as a match, which words a search
// result looks for, and how the matches are drawn. Apart from the schema, since none of it is stored.

export {
  createFindPlugin,
  decoratedRange,
  docMatches,
  type FindParams,
  findPluginKey,
  viewportRange,
  WHOLE_DOC,
  wordsToFind,
} from "./findDecorations";
export { readTextblock } from "./textblocks";
export { findDocMatches } from "./textSearch";
