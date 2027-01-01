import { ActionIcon, Tooltip } from "@mantine/core";
import type { Icon } from "@tabler/icons-react";

interface SearchToggleProps {
  label: string;
  icon: Icon;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}

/** A button in the field for a search, which leaves the focus there. */
export function SearchToggle({ label, icon: Icon, isOn, onChange }: SearchToggleProps) {
  return (
    <Tooltip label={label}>
      <ActionIcon
        size={22}
        variant={isOn ? "filled" : "subtle"}
        color={isOn ? undefined : "gray"}
        aria-label={label}
        aria-pressed={isOn}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onChange(!isOn)}
      >
        <Icon size={16} />
      </ActionIcon>
    </Tooltip>
  );
}
