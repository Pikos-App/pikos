import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { TooltipIconButton } from "@/shared/components/TooltipIconButton";

import { useLeftNavToggle } from "../hooks/useLeftNavToggle";

export function SidebarToggleButton() {
  const leftNav = useLeftNavToggle();

  return (
    <TooltipIconButton
      icon={leftNav.isOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
      label={leftNav.isOpen ? "Hide sidebar" : "Show sidebar"}
      onClick={leftNav.toggle}
      shortcut="mod+\"
    />
  );
}
