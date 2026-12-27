import type { Preferences } from "@develop/server/preferences";
import { Select, Stack, Switch, Text, Title } from "@mantine/core";
import { useState } from "react";
import { api } from "../api.ts";

const STYLES: { value: Preferences["terminal.cursorStyle"]; label: string }[] = [
  { value: "block", label: "Block" },
  { value: "bar", label: "Bar" },
  { value: "underline", label: "Underline" },
];

interface TerminalPreferencesProps {
  preferences: Preferences;
  onSaved: (preferences: Preferences) => void;
}

export function TerminalPreferences({ preferences, onSaved }: TerminalPreferencesProps) {
  const [failed, setFailed] = useState(false);

  const finish = ({ data }: { data: Preferences | null }) => {
    if (data) onSaved(data);
    setFailed(!data);
  };

  return (
    <Stack>
      <Title order={3} size="h4">
        Terminal
      </Title>
      <Select
        label="Cursor Style"
        data={STYLES}
        allowDeselect={false}
        value={preferences["terminal.cursorStyle"]}
        onChange={(value) => {
          if (value) api.preferences["terminal.cursorStyle"].put({ value }).then(finish);
        }}
      />
      <Switch
        label="Blinking Cursor"
        checked={preferences["terminal.cursorBlink"]}
        onChange={({ currentTarget: { checked } }) => {
          api.preferences["terminal.cursorBlink"].put({ value: checked }).then(finish);
        }}
      />
      {failed && (
        <Text size="sm" c="red" role="alert">
          The server could not save this
        </Text>
      )}
    </Stack>
  );
}
