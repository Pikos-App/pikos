import { format } from "date-fns";

/** What an all-day drop's tag says: "Wed, all day". */
export function allDayDropWhenLabel(day: Date): string {
  return `${format(day, "EEE")}, all day`;
}
