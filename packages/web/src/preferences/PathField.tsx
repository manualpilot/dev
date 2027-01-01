import { type AutocompleteProps, Box, Button, Group } from "@mantine/core";
import { type SubmitEvent, useRef, useState } from "react";
import { api } from "../api.ts";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";
import type { FieldProps } from "./fields.tsx";

interface PathFieldProps extends FieldProps {
  preference: "git.defaultWorktreePath" | "rust.toolchain";
  classNames?: AutocompleteProps["classNames"];
}

export function WorktreePathField(props: Omit<PathFieldProps, "preference">) {
  return <PathField {...props} preference="git.defaultWorktreePath" />;
}

/** The directory of Rust, which is that of rustup or of a toolchain. Without one, the server finds it itself. */
export function ToolchainPathField(props: Omit<PathFieldProps, "preference">) {
  return <PathField {...props} preference="rust.toolchain" />;
}

/** For a directory, which is saved with a button or with Enter. */
function PathField({ preference, label, preferences, onSaved, classNames }: PathFieldProps) {
  const [path, setPath] = useState(preferences[preference]);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const { data, error } = await api.preferences[preference].put({ value: path });
    setSaving(false);
    if (data) {
      onSaved(data);
      // The server may have written it in another way.
      setPath(data[preference]);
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
        classNames={classNames}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={path}
        onChange={setPath}
        error={error}
        // The button is next to the field because the suggestions for the directory cover what is below that.
        inputContainer={(input) => (
          <Group className="preferences-path" gap="xs" wrap="nowrap">
            <Box flex={1}>{input}</Box>
            <Button type="submit" loading={saving} disabled={path === preferences[preference]} flex="none">
              Save
            </Button>
          </Group>
        )}
      />
    </form>
  );
}
