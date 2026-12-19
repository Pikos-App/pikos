import { quickAddHighlightTokens } from "@pikos/core";
import { Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/shared/components/EmptyState";
import { Keycap } from "@/shared/components/Keycap";
import { QuickAddSentence } from "@/shared/components/QuickAddSentence";
import { useUI } from "@/shared/context/UIContext";

import { ConnectCalendarOffer } from "./BringInOffers";

const FIRST_PAGE_EXAMPLE = {
  line: "Call the dentist today 3pm !high",
  title: "Call the dentist",
};

/** What Today shows on a first launch, until the first page is added. */
export function FirstPageInvitation() {
  const { setOpenDialog } = useUI();
  const tokens = quickAddHighlightTokens(FIRST_PAGE_EXAMPLE.line, FIRST_PAGE_EXAMPLE.title);

  return (
    <EmptyState icon={Sun} message="What’s coming up this week?">
      <p>
        <QuickAddSentence folderColor={null} tokens={tokens} value={FIRST_PAGE_EXAMPLE.line} />
      </p>
      <Button className="mt-1" onClick={() => setOpenDialog("quick-add")} variant="primary">
        Try it
        <Keycap aria-hidden combo="Mod+N" tone="onFill" />
      </Button>
      <ConnectCalendarOffer />
    </EmptyState>
  );
}
