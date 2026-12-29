import { Box, Button, Group } from "@mantine/core";
import { type SubmitEvent, useRef, useState } from "react";
import { api } from "../api.ts";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";
import type { FieldProps } from "./fields.tsx";

const KEY = "git.defaultWorktreePath";

export function WorktreePathField({ label, preferences, onSaved }: FieldProps) {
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
      <DirectoryInput
        ref={inputRef}
        label={label}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={path}
        onChange={setPath}
        error={error}
        // The button is next to the field because the suggestions for the directory cover what is below that.
        inputContainer={(input) => (
          <Group gap="xs" wrap="nowrap">
            <Box flex={1}>{input}</Box>
            <Button type="submit" loading={saving} disabled={path === preferences[KEY]} flex="none">
              Save
            </Button>
          </Group>
        )}
      />
    </form>
  );
}
