import { Button, Group, Stack, Title } from "@mantine/core";
import type { Preferences } from "@manualpilot/develop-server/preferences";
import { type SubmitEvent, useRef, useState } from "react";
import { api } from "../api.ts";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";

const KEY = "git.defaultWorktreePath";

interface GitPreferencesProps {
  preferences: Preferences;
  onSaved: (preferences: Preferences) => void;
}

export function GitPreferences({ preferences, onSaved }: GitPreferencesProps) {
  const [path, setPath] = useState(preferences[KEY]);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const { data, error } = await api.preferences[KEY].put({ value: path });
    setSaving(false);
    if (data) {
      onSaved(data);
      // The server may have written it in another way.
      setPath(data[KEY]);
    }
    setError(
      error ? (error.status === 400 ? error.value.error : "The server could not save this") : undefined,
    );
    // The button cannot be used now, or there is something to correct.
    inputRef.current?.focus();
  };

  return (
    <form onSubmit={submit}>
      <Stack>
        {/* The button is up here because the suggestions for the directory cover what is below the field. */}
        <Group justify="space-between" wrap="nowrap">
          <Title order={3} size="h4">
            Git
          </Title>
          <Button type="submit" loading={saving} disabled={path === preferences[KEY]} flex="none">
            Save
          </Button>
        </Group>
        <DirectoryInput
          ref={inputRef}
          label="Default Worktree Path"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={path}
          onChange={setPath}
          error={error}
        />
      </Stack>
    </form>
  );
}
