import { NameInput } from "../NameInput.tsx";
import type { OpenView } from "./useTabAreas.ts";
import "./TabNameInput.css";

interface TabNameInputProps {
  tab: OpenView;
  /** Returns whether it worked. */
  onSave: (name: string) => Promise<boolean>;
  onClose: () => void;
}

/** The field for the name of a tab. An empty name gives a terminal that of the program that runs. */
export function TabNameInput({ tab, onSave, onClose }: TabNameInputProps) {
  const isTerminal = tab.kind === "Terminal";
  return (
    <NameInput
      label="Tab name"
      className="tab-name-input"
      name={tab.title}
      isFile={!isTerminal}
      isOptional={isTerminal}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
