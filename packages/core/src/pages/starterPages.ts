// The pages a new workspace starts with, shared by both apps. Each app writes the rest of its own,
// since one says click and the other says tap.

import starterPages from "./starterPages.json";

/** Days on from the first launch, and wall-clock times as HH:MM. */
export interface StarterPageDate {
  day: number;
  start: string;
  end: string;
}

export interface StarterPage {
  title: string;
  /** The page's first line. */
  lesson: string;
  tags: string[];
  date: StarterPageDate | null;
}

export const STARTER_FOLDER: { name: string; color: string } = starterPages.folder;
export const STARTER_PAGES: StarterPage[] = starterPages.pages;
