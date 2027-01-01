import { NameInput } from "../NameInput.tsx";
import type { OpenView } from "./useTabAreas.ts";
import "./TabNameInput.css";

interface TabNameInputProps {
  tab: OpenView;
  /** Returns whether it worked. */
  onSave: (name: string) => Promise<boolean>;
  onClose: () => void;
}

/**
 * The field for the name of a tab. An empty name gives a terminal that of the program that runs, a query that of its data
 * source, and a file outside of the worktree its own.
 */
export function TabNameInput({ tab, onSave, onClose }: TabNameInputProps) {
  return (
    <NameInput
      label="Tab name"
      className="tab-name-input"
      name={tab.title}
      isFile={tab.kind === "File" || tab.kind === "Buffer"}
      isOptional={tab.kind === "Terminal" || tab.kind === "Query" || tab.kind === "External"}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
