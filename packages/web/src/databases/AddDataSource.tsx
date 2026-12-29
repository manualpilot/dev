import { ActionIcon, Button, Group, Modal, Stack } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { type SubmitEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { focusView } from "../layout/focus.ts";
import { useLatestTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";
import { addSqlite } from "./data-source-actions.ts";

/** The button to add a data source, with the modal for that. The new one shows with a query. */
export function AddDataSource() {
  const [opened, setOpened] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const latestTabs = useLatestTabAreas();

  const cancel = () => {
    flushSync(() => setOpened(false));
    buttonRef.current?.focus();
  };
  const show = (id: number) => {
    const { area } = flushSync(() => {
      setOpened(false);
      return latestTabs.current.openQuery(id);
    });
    focusView(area);
  };

  return (
    <>
      <ActionIcon
        ref={buttonRef}
        variant="subtle"
        color="gray"
        size="sm"
        aria-label="Add data source"
        onClick={() => setOpened(true)}
      >
        <IconPlus size={16} />
      </ActionIcon>
      <Modal
        title="Add data source"
        centered
        withCloseButton={false}
        opened={opened}
        onClose={cancel}
        // Mantine does this after a while, which would take the focus from the new one.
        returnFocus={false}
      >
        <AddDataSourceForm onCancel={cancel} onAdded={show} />
      </Modal>
    </>
  );
}

interface AddDataSourceFormProps {
  onCancel: () => void;
  onAdded: (id: number) => void;
}

function AddDataSourceForm({ onCancel, onAdded }: AddDataSourceFormProps) {
  const { name: session, worktree } = useCurrentSession();
  const [path, setPath] = useState("");
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const added = await addSqlite(session, path);
    if (typeof added !== "string") return onAdded(added.id);
    setSaving(false);
    setProblem(added);
    inputRef.current?.focus();
  };

  return (
    <form onSubmit={submit}>
      <Stack>
        <DirectoryInput
          ref={inputRef}
          data-autofocus
          label="SQLite file"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          isFile
          root={/^[/~]/.test(path) ? undefined : worktree}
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
            Add
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
