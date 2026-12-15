import { useImportBatch } from "@/shared/context/ImportContext";
import { usePages } from "@/shared/context/PagesContext";
import { type SettingsSection, useUI } from "@/shared/context/UIContext";

interface OfferProps {
  action: string;
  question: string;
  section: SettingsSection;
}

function Offer({ action, question, section }: OfferProps) {
  const { setSettingsOpen, setSettingsSection } = useUI();

  function openSection() {
    setSettingsSection(section);
    setSettingsOpen(true);
  }

  return (
    <p className="type-ui-sm text-muted-foreground">
      {question}{" "}
      <button
        className="text-action transition-opacity duration-[var(--transition-fast)] hover:opacity-80"
        onClick={openSection}
      >
        {action}
      </button>
    </p>
  );
}

/** Gone once a calendar is connected. */
export function ConnectCalendarOffer() {
  const { folders } = usePages();
  const hasConnectedCalendar = folders.some((folder) => folder.isExternalCalendar);
  if (hasConnectedCalendar) return null;

  return (
    <Offer
      action="Connect your calendar"
      question="Keep your events in another app?"
      section="calendar-sync"
    />
  );
}

/** Gone once anything has been imported. */
export function ImportOffer() {
  const { hasImported } = useImportBatch();
  if (hasImported) return null;

  return (
    <Offer
      action="Import your notes and tasks"
      question="Coming from Obsidian, TickTick or Todoist?"
      section="data"
    />
  );
}
