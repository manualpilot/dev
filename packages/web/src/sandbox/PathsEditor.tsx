import { Button, CloseButton, Group, Stack, Text } from "@mantine/core";
import type { SandboxSettings } from "@manualpilot/mp-dev-server/sandboxes";
import { type SubmitEvent, useState } from "react";
import { api } from "../api.ts";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";
import "./SandboxView.css";

interface PathsEditorProps {
  workspace: string;
  paths: readonly string[];
  /** Whether those are the ones that the server found. */
  isDefault: boolean;
  onSaved?: (settings: SandboxSettings) => void;
}

/** The paths of the user that the sandboxes of a workspace can read, and a form to add one. */
export function PathsEditor({ workspace, paths, isDefault, onSaved }: PathsEditorProps) {
  const [path, setPath] = useState("");
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);

  /** Without paths, it goes back to the default. Returns whether it worked. */
  const save = async (paths: string[] | null) => {
    setSaving(true);
    const { data, error } = await api.workspaces({ name: workspace }).sandbox.paths.put({ paths });
    setSaving(false);
    if (data) onSaved?.(data);
    const isRefused = error?.status === 400 && "error" in error.value;
    setProblem(error ? (isRefused ? error.value.error : "The server could not save this") : undefined);
    return !error;
  };
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    if (await save([...new Set([...paths, path.trim()])])) setPath("");
  };

  return (
    <form onSubmit={submit}>
      <Stack gap="xs">
        <ul className="sandbox-list" aria-label="Readable paths">
          {paths.map((path) => (
            <li key={path} className="sandbox-item">
              <Text size="sm" ff="monospace" className="sandbox-name">
                {path}
              </Text>
              <CloseButton
                size="sm"
                aria-label={`Remove ${path}`}
                disabled={saving}
                onClick={() => save(paths.filter((other) => other !== path))}
              />
            </li>
          ))}
        </ul>
        <DirectoryInput
          size="xs"
          isFile
          aria-label="Readable path"
          placeholder="~/.zshrc"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          // The buttons are below.
          comboboxProps={{ position: "top" }}
          value={path}
          onChange={setPath}
          error={problem}
        />
        <Group gap="xs" grow>
          <Button type="submit" size="xs" disabled={!path.trim()} loading={saving}>
            Add path
          </Button>
          {!isDefault && (
            <Button size="xs" variant="default" disabled={saving} onClick={() => save(null)}>
              Reset
            </Button>
          )}
        </Group>
      </Stack>
    </form>
  );
}
