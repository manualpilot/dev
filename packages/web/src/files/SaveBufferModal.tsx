import { Button, Group, Modal, Stack } from "@mantine/core";
import { type SubmitEvent, useEffect, useRef, useState } from "react";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";

interface SaveBufferModalProps {
  opened: boolean;
  /** The name of the buffer. Undefined until there is one to save. */
  name: string | undefined;
  onCancel: () => void;
  /** Gets the path from the worktree. Returns what went wrong, if anything. */
  onSave: (path: string) => Promise<string | undefined>;
}

/** Asks where in the worktree to save a buffer. */
export function SaveBufferModal({ opened, name = "", onCancel, onSave }: SaveBufferModalProps) {
  return (
    <Modal
      title={`Save ${name}`}
      centered
      withCloseButton={false}
      styles={{ title: { overflowWrap: "anywhere" } }}
      opened={opened}
      onClose={onCancel}
    >
      <SaveBufferForm name={name} onCancel={onCancel} onSave={onSave} />
    </Modal>
  );
}

function SaveBufferForm({ name, onCancel, onSave }: Omit<SaveBufferModalProps, "opened"> & { name: string }) {
  const { worktree } = useCurrentSession();
  const [path, setPath] = useState(name);
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // So that typing replaces it. The modal gives the field the focus.
  useEffect(() => inputRef.current?.select(), []);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const typed = path.trim();
    const problem = typed ? await onSave(typed) : "Enter a path";
    setSaving(false);
    setProblem(problem);
    if (problem !== undefined) inputRef.current?.focus();
  };

  return (
    <form onSubmit={submit}>
      <Stack>
        <DirectoryInput
          ref={inputRef}
          data-autofocus
          label="Path"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          root={worktree}
          // The buttons are below.
          comboboxProps={{ position: "top" }}
          value={path}
          onChange={(path) => {
            setPath(path);
            setProblem(undefined);
          }}
          error={problem}
        />
        <Group justify="flex-end" gap={8}>
          <Button variant="default" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
