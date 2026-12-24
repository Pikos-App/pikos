import { Button } from "@/components/ui/button";
import { useImportBatch } from "@/shared/context/ImportContext";
import { usePages } from "@/shared/context/PagesContext";
import { type SettingsSection, useUI } from "@/shared/context/UIContext";

function useOpenSettings() {
  const { setSettingsOpen, setSettingsSection } = useUI();

  return (section: SettingsSection) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };
}

interface OfferProps {
  action: string;
  question: string;
  section: SettingsSection;
}

function Offer({ action, question, section }: OfferProps) {
  const openSettings = useOpenSettings();

  return (
    <p className="text-sm text-text-tertiary">
      {question}{" "}
      <Button onClick={() => openSettings(section)} variant="link">
        {action}
      </Button>
    </p>
  );
}

function useHasConnectedCalendar() {
  const { folders } = usePages();

  return folders.some((folder) => folder.isExternalCalendar);
}

/** Gone once a calendar is connected. */
export function ConnectCalendarOffer() {
  const hasConnectedCalendar = useHasConnectedCalendar();
  if (hasConnectedCalendar) return null;

  return (
    <Offer
      action="Connect your calendar"
      question="Keep your events in another app?"
      section="calendar-sync"
    />
  );
}

/** The same offer at the foot of a first launch's Today, quiet so the invitation above it leads. */
export function QuietCalendarOffer() {
  const openSettings = useOpenSettings();
  const hasConnectedCalendar = useHasConnectedCalendar();
  if (hasConnectedCalendar) return null;

  return (
    <div className="mt-auto flex shrink-0 justify-center py-[calc(16px*var(--ui-text-scale,1))]">
      <Button onClick={() => openSettings("calendar-sync")} variant="link-quiet">
        Connect a calendar
      </Button>
    </div>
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
