import { ActionIcon, Button, Group, Menu, Modal, Stack, TextInput } from "@mantine/core";
import type { DatabaseKind } from "@manualpilot/mp-dev-server/databases";
import { IconPlus } from "@tabler/icons-react";
import { type SubmitEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { focusView } from "../layout/focus.ts";
import { useLatestTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";
import { addServer, addSqlite } from "./data-source-actions.ts";
import { openAdded } from "./object-nodes.ts";

const NAMES: Record<DatabaseKind, string> = {
  sqlite: "SQLite",
  postgres: "Postgres",
  mysql: "MySQL / MariaDB",
  redis: "Redis / Valkey",
};
const KINDS = Object.keys(NAMES) as DatabaseKind[];

/** The button to add a data source, with a menu for its kind and the modal for that. The new one shows with a query. */
export function AddDataSource() {
  const [opened, setOpened] = useState(false);
  // It stays the same while the modal fades out.
  const [kind, setKind] = useState<DatabaseKind>("sqlite");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { doc } = useCurrentSession();
  const latestTabs = useLatestTabAreas();

  const open = (kind: DatabaseKind) => {
    setKind(kind);
    setOpened(true);
  };
  const cancel = () => {
    flushSync(() => setOpened(false));
    buttonRef.current?.focus();
  };
  const show = (id: number) => {
    openAdded(doc, id);
    const { area } = flushSync(() => {
      setOpened(false);
      return latestTabs.current.openQuery(id);
    });
    focusView(area);
  };

  return (
    <>
      <Menu
        shadow="md"
        position="bottom-end"
        offset={2}
        // Mantine does this after a while, which would take the focus from the modal.
        returnFocus={false}
        onClose={() => {
          if (dropdownRef.current?.contains(document.activeElement)) buttonRef.current?.focus();
        }}
      >
        <Menu.Target>
          <ActionIcon ref={buttonRef} variant="subtle" color="gray" size="sm" aria-label="Add data source">
            <IconPlus size={16} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown ref={dropdownRef}>
          {KINDS.map((kind) => (
            <Menu.Item key={kind} onClick={() => open(kind)}>
              {NAMES[kind]}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
      <Modal
        title="Add data source"
        centered
        withCloseButton={false}
        opened={opened}
        onClose={cancel}
        // Mantine does this after a while, which would take the focus from the new one.
        returnFocus={false}
      >
        <AddDataSourceForm kind={kind} onCancel={cancel} onAdded={show} />
      </Modal>
    </>
  );
}

interface AddDataSourceFormProps {
  kind: DatabaseKind;
  onCancel: () => void;
  onAdded: (id: number) => void;
}

function AddDataSourceForm({ kind, onCancel, onAdded }: AddDataSourceFormProps) {
  const { name: session, worktree } = useCurrentSession();
  /** The path of a file for SQLite, and a URL for the others. */
  const [location, setLocation] = useState("");
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const added = await (kind === "sqlite"
      ? addSqlite(session, location)
      : addServer(session, kind, location));
    if (typeof added !== "string") return onAdded(added.id);
    setSaving(false);
    setProblem(added);
    inputRef.current?.focus();
  };

  const change = (location: string) => {
    setLocation(location);
    setProblem(undefined);
  };
  const inputProps = {
    ref: inputRef,
    "data-autofocus": true,
    autoComplete: "off",
    autoCapitalize: "off",
    spellCheck: false,
    value: location,
    error: problem,
  } as const;
  return (
    <form onSubmit={submit}>
      <Stack>
        {kind === "sqlite" ? (
          <DirectoryInput
            {...inputProps}
            label={`${NAMES[kind]} file`}
            isFile
            root={/^[/~]/.test(location) ? undefined : worktree}
            // The buttons are below.
            comboboxProps={{ position: "top" }}
            onChange={change}
          />
        ) : (
          <TextInput
            {...inputProps}
            label={`${NAMES[kind]} URL`}
            onChange={({ currentTarget }) => change(currentTarget.value)}
          />
        )}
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
