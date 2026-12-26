/** A count with its noun, as a person reads it: "1 page", "2 pages". */
export function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
