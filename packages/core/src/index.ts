// @pikos/core — pure TS: types, parsers, storage interface
// Zero Tauri / React / DOM dependencies

// Type only: this index feeds the production entry chunk, and a value re-export would pin the
// whole test double (and the recurrence engine) into it. Import the class from
// "@pikos/core/testing".
export type { MockStorageAdapter } from "./adapters/MockStorageAdapter";
export * from "./adapters/NoopPlatformAdapter";
export { evict } from "./cache/eviction";
export type { Evicted, Pinned } from "./cache/eviction";
export { PageStore, summaryBytes } from "./cache/pageStore";
export type { WriteOutcome } from "./cache/pageStore";
export { ViewCache, viewName } from "./cache/viewCache";
export type { FetchToken, ViewEntry } from "./cache/viewCache";
export {
  allDayExtraDays,
  assignAllDayRows,
  assignStableAllDayRows,
  barPositionStyle,
  buildAllDayBars,
  buildAllDayItems,
  computeAllDayEdgeResize,
  crossingMidnightsCount,
  firstFreeRowInSpan,
  isAllDayPage,
  shiftAllDayEnd,
} from "./calendar/allDayLayout";
export type { AllDayBar, AllDayBarPosition, AllDayItem } from "./calendar/allDayLayout";
export {
  ALL_DAY_BAR_HEIGHT,
  ALL_DAY_ROW_HEIGHT,
  ALL_DAY_TOP_PADDING,
  CASCADE_OFFSET_PCT,
  CHIP_STACKED_THRESHOLD,
  CLICK_DELAY,
  COLLAPSED_BAND_HEIGHT,
  COMPACT_BLOCK_HEIGHT,
  COMPACT_MODE_WIDTH_PX,
  DEFAULT_COLLAPSE_CONFIG,
  DEFAULT_EVENT_COLOR,
  DRAG_THRESHOLD,
  GRID_END_HOUR,
  GRID_HEIGHT,
  GRID_START_HOUR,
  HOUR_HEIGHT,
  MAX_BOTTOM_HOUR,
  MAX_TOP_HOUR,
  MIN_BOTTOM_HOUR,
  MIN_TIMED_MINUTES,
  MIN_TOP_HOUR,
  MIN_VISIBLE_HOURS,
  OVERFLOW_MIN_WIDTH_PX,
  TITLE_MIN_WIDTH_PX,
  VISIBLE_HOURS,
} from "./calendar/calendarConstants";
export type { CalendarCollapseConfig } from "./calendar/calendarConstants";
export {
  addClockMinutes,
  atClockMinutes,
  buildCalendarDays,
  buildCollapseGeometry,
  clampBottomHour,
  clampTopHour,
  clockMinutesBetween,
  collapsedBandInnerOffset,
  collapsedBandPillHeight,
  computeCalendarMetrics,
  DEFAULT_METRICS,
  fallsShortOf,
  mapDateToY,
  mapHourToY,
  mapYToDate,
  mapYToHour,
  shortestBlockMinutes,
  snapY,
  snapYCollapse,
  timeToY,
  weekDays,
  weekEnd,
  weekStart,
  yToDate,
} from "./calendar/calendarGeometry";
export type { CalendarMetrics, CollapseGeometry } from "./calendar/calendarGeometry";
export {
  buildDayBlocks,
  timedPagesByDay,
  warmBlockInstants,
  timedPagesInRange,
  collapseUnderWidth,
  uncoveredHeight,
  remapBlocksForCollapse,
  setUnplaceablePageReporter,
} from "./calendar/calendarLayout";
export type {
  CalendarBlock,
  OverflowPill,
  RemappedBlocks,
  UnplaceablePageReporter,
} from "./calendar/calendarLayout";
export {
  CALENDAR_DENSITY_STEPS,
  clampDayCount,
  dayCountColumns,
  dayCountNavStep,
  DEFAULT_CALENDAR_DENSITY,
  LEGACY_CALENDAR_DENSITIES,
  stepCalendarDensity,
  toCalendarDensity,
} from "./calendar/dayCount";
export type { CalendarDayCount, CalendarDensity } from "./calendar/dayCount";
export {
  buildMonthGrid,
  MONTH_CELL_MAX_EVENTS,
  monthGridDays,
  placeMonthWeek,
} from "./calendar/monthGrid";
export type { CalendarViewMode, MonthCell, MonthCellEvent } from "./calendar/monthGrid";
export {
  currentPaletteColor,
  defaultColorForProvider,
  PALETTE_COLORS,
  withCurrentColor,
} from "./constants/colors";
export type { PaletteColor } from "./constants/colors";
export {
  NLP_PRIORITY_MAP,
  PRIORITY_CHECKBOX_COLORS,
  PRIORITY_COLORS,
  PRIORITY_LABELS,
} from "./constants/priorities";
export * from "./errors";
export { caldavSendsPasswordInClear } from "./format/caldavIdentity";
export {
  computeEndTimeLabel,
  DAYS_PRESETS,
  DURATION_PRESETS,
  formatDayAndTime,
  formatDurationLabel,
  formatTriggerLabel,
  parseCustomDurationStr,
  parseCustomTimeStr,
  TIME_SLOTS,
  toISODateOnly,
  toISODateTime,
} from "./format/dateTimePicker";
export type { TimeSlot } from "./format/dateTimePicker";
export { finishedDayLines } from "./format/finishedDay";
export type { TomorrowStart } from "./format/finishedDay";
export { formatElapsed, formatSessionLength, MIN_SESSION_S } from "./format/focusDuration";
export { formatDateRange } from "./format/formatDateRange";
export {
  formatClockTime,
  formatHourLine,
  formatMultiDayTimeRange,
  formatTimeRange,
  setClockIs24Hour,
} from "./format/formatTime";
export {
  formatComesBack,
  formatCompactTime,
  formatLongDate,
  formatNowUntil,
  formatPageDate,
  isDueSoon,
  nextDueTodayId,
  nowUntil,
  rowDateTone,
} from "./format/pageDateLabel";
export type { DatedRow, PageDateLabel, RowDateTone } from "./format/pageDateLabel";
export { syncedScheduleLabel } from "./format/syncedScheduleLabel";
export { counted } from "./import/counted";
export {
  applyMappings,
  detectUniqueValues,
  parseCSV,
  parseDurationToMinutes,
  prepareCSVRows,
  suggestColumnMappings,
  suggestValueMappings,
} from "./import/csv";
export type { PreparedCSV, SuggestedMappings } from "./import/csv";
export type { ImportChoices } from "./import/existing";
export { choosePages, markExisting } from "./import/existing";
export { importLinkResolver } from "./import/links";
export type { TitledPage } from "./import/links";
export {
  extractImageRefs,
  imageRefCandidates,
  extractWikilinks,
  parseFrontmatter,
  parseMarkdownVault,
  transformCallouts,
} from "./import/markdown";
export type { VaultFile } from "./import/markdown";
export type {
  ColumnMapping,
  CSVMappingConfig,
  ImageRef,
  ImportFolder,
  ImportMeta,
  ImportPage,
  ImportPlan,
  ImportWarning,
  PikosFieldKey,
  ValueMapping,
} from "./import/types";
export { bodyWithTitleLinks, cleanTitle, formatSchedule, formatTimeAgo } from "./import/utils";
export * from "./kv";
export {
  BREAKPOINTS,
  getCalendarDayCount,
  getLayoutMode,
  shouldHideSidebar,
  shouldOverlayPageList,
} from "./layout/breakpoints";
export type { LayoutMode } from "./layout/breakpoints";
export { buildPageListRows } from "./layout/buildPageListRows";
export type {
  BuildPageListRowsInput,
  BuildPageListRowsResult,
  PageListDaySection,
  ListSection,
  ListSlot,
  SlotRef,
  VirtualRow,
} from "./layout/buildPageListRows";
export { DAY_BEFORE_MINUTES, parseInput } from "./nlp/parser";
export type { ParseResult, ParsedInput } from "./nlp/parser";
export { quickAddHighlightTokens } from "./nlp/quickAddHighlight";
export type { QuickAddHighlightKind, QuickAddHighlightToken } from "./nlp/quickAddHighlight";
export { buildSearchFilter, parseSearchQuery } from "./nlp/searchQuery";
export type { ParsedSearchQuery, SearchFilterBuild } from "./nlp/searchQuery";
export {
  moveOverdueToTodayLabel,
  planMoveOverdueToToday,
  planSeriesCatchUp,
} from "./pages/moveOverdueToToday";
export type { OverdueMove, OverdueMovePlan, SeriesCatchUp } from "./pages/moveOverdueToToday";
export { deleteAsksWhichDates, pageActions } from "./pages/pageActions";
export type { PageAction, PageActionId, PageActionRefusal } from "./pages/pageActions";
export {
  belongsToView,
  compareByScheduledStart,
  folderIdForView,
  getCompletedTodayPages,
  getCompletedViewPages,
  getVisiblePages,
  groupTodayPages,
  isDateGroupedView,
  isSmartViewId,
  SMART_VIEW_IDS,
  sortPages,
  UPCOMING_WINDOW_DAYS,
  upcomingWindowEnd,
} from "./pages/pageFilters";
export type { SmartViewId, SortMode } from "./pages/pageFilters";
export { computeScheduleTransition, moveScheduleToDay, normalizeEndInput } from "./pages/schedule";
export { STARTER_FOLDER, STARTER_PAGES } from "./pages/starterPages";
export type { StarterPage, StarterPageDate } from "./pages/starterPages";
export { withTodayOccurrences } from "./pages/todayOccurrences";
export { partitionToggleSelection } from "./pages/toggleSelection";
export type { ToggleSelectionGroups } from "./pages/toggleSelection";
export { groupUpcomingPages, upcomingDayLabel } from "./pages/upcoming";
export type { UpcomingDaySection } from "./pages/upcoming";
export {
  datesNewPageToday,
  folderIdForNewPage,
  folderIdForRestoredPage,
  writableFolders,
} from "./pages/writableFolders";
export * from "./platform";
export * from "./storage";
export { STORAGE_READS, watchWrites } from "./storageReads";
export type { WriteWatcher } from "./storageReads";
export { accountAddress, accountProviderLabel, accountServerUrl } from "./sync/accountLabel";
export {
  accountConnectionState,
  accountsNotSyncing,
  calendarSyncDot,
  NOT_SYNCING_AFTER_MS,
  STALE_AFTER_MS,
} from "./sync/syncStatus";
export type {
  AccountConnectionState,
  AccountNotSyncing,
  SyncDotMeta,
  SyncDotState,
} from "./sync/syncStatus";
export * from "./types";
export { ASSET_DIR, resolveAssetPath } from "./utils/assetPath";
export {
  dateKey,
  formatDateOnly,
  formatLocalISO,
  getLocalTimezone,
  isAllDayIso,
  isTimedIso,
  localToday,
  nowLocalISO,
  parseLocalISO,
} from "./utils/dates";
export { extractText } from "./utils/extractText";
export { fuzzyMatchFolder } from "./utils/fuzzyMatchFolder";
export { withLinkScheme } from "./utils/linkAddress";
export {
  deriveTags,
  findRecurringOccurrenceClone,
  isBodyFromNewerBuild,
  isDone,
  isOpen,
  toggledStatus,
  toPageSummary,
} from "./utils/page";
export { linkTargets, resolveWikilinks, wikilinkTitles } from "./utils/pageLinks";
export {
  alignWeeklyRuleToAnchor,
  buildRrule,
  computeNextEnd,
  expandRecurrenceForRange,
  missedOccurrencesBetween,
  nextOccurrenceAfter,
  occurrenceDateOf,
  optionsForFreq,
  optionsWithEnd,
  parseRrule,
  rawExpandRule,
  rruleEditWouldDegrade,
  rruleToLabel,
  rruleToShortLabel,
  snapAnchorToRule,
  snapScheduleToRule,
} from "./utils/recurrence";
export type {
  RecurrenceFreq,
  RecurrenceOptions,
  RecurrenceWeekday,
  VirtualOccurrence,
} from "./utils/recurrence";
export { anchorMoveUpdate, applyAnchorMove, resolveAnchorMove } from "./utils/scheduleAnchor";
export type { AnchorMove } from "./utils/scheduleAnchor";
export { ftsTokens } from "./utils/search";
export { emojiAwareCompare, stripLeadingEmoji } from "./utils/sort";
export type { ViewerScheduled } from "./utils/syncedTime";
export { resolveSyncedInstant, viewerEnd, viewerStart, viewerWallClock } from "./utils/syncedTime";
export {
  utcInstant,
  expandRecurrenceInZone,
  normalizeUntilToZone,
  utcToWallClock,
  wallClockToUtc,
} from "./utils/zoned";
export type { ZonedOccurrence } from "./utils/zoned";
