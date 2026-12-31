// What keeps a long page quick in every editor: its first screen is drawn before the rest, and its
// words are counted by rereading only the blocks that changed.

export {
  FIRST_SCREEN_SIZE,
  loadPageContent,
  openPageContent,
  REST_OF_PAGE_META,
  type RestOfPage,
} from "./pageLoad";
export { type PageStats, pageStats } from "./pageStats";
