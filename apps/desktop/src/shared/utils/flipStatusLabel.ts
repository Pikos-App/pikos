/** What a tick's notice says, whether one page was ticked or a selection: "Completed 1 page",
 *  "Reopened 2 pages", "Completed 2 pages, reopened 1". */
export function flipStatusLabel(completed: number, reopened: number): string {
  const count = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

  if (reopened === 0) return `Completed ${count(completed)}`;
  if (completed === 0) return `Reopened ${count(reopened)}`;
  return `Completed ${count(completed)}, reopened ${reopened}`;
}
