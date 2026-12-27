import { Select, Stack, Text, Title } from "@mantine/core";
import type { Preferences } from "@manualpilot/develop-server/preferences";
import { useState } from "react";
import { api } from "../api.ts";
import { MONOSPACE_FONT_OPTIONS, UI_FONT_OPTIONS } from "../fonts.ts";

interface FontPreferencesProps {
  preferences: Preferences;
  onSaved: (preferences: Preferences) => void;
}

export function FontPreferences({ preferences, onSaved }: FontPreferencesProps) {
  const [failed, setFailed] = useState(false);

  const finish = ({ data }: { data: Preferences | null }) => {
    if (data) onSaved(data);
    setFailed(!data);
  };

  return (
    <Stack>
      <Title order={3} size="h4">
        Fonts
      </Title>
      <Select
        label="Interface"
        data={UI_FONT_OPTIONS}
        allowDeselect={false}
        value={preferences["font.ui"]}
        onChange={(value) => {
          if (value) api.preferences["font.ui"].put({ value }).then(finish);
        }}
      />
      <Select
        label="Editor"
        data={MONOSPACE_FONT_OPTIONS}
        allowDeselect={false}
        value={preferences["font.editor"]}
        onChange={(value) => {
          if (value) api.preferences["font.editor"].put({ value }).then(finish);
        }}
      />
      <Select
        label="Terminal"
        data={MONOSPACE_FONT_OPTIONS}
        allowDeselect={false}
        value={preferences["font.terminal"]}
        onChange={(value) => {
          if (value) api.preferences["font.terminal"].put({ value }).then(finish);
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
