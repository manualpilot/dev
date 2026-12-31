import { ActionIcon, Alert, Button, Group, Modal, NavLink } from "@mantine/core";
import type { Workspace } from "@manualpilot/mp-dev-server/workspaces";
import { IconPlus, IconSettings } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { PreferencesModal } from "../preferences/PreferencesModal.tsx";
import { AddWorkspace } from "./AddWorkspace.tsx";
import { leaveWorkspace } from "./leave.ts";
import { WorkspaceSettings } from "./WorkspaceSettings.tsx";
import "./WorkspaceManager.css";

interface ContentProps {
  /** Undefined until the server has sent it. */
  list: readonly Workspace[] | undefined;
  listFailed: boolean;
  refresh: () => Promise<void>;
  /** The workspace whose page this is, if any. */
  currentName?: string;
  /** Goes above everything else. */
  notice?: string;
}

interface WorkspaceManagerProps extends ContentProps {
  opened: boolean;
  /** Without this the modal cannot be closed, for when there is nothing behind it. */
  onClose?: () => void;
}

/**
 * The modal to manage workspaces: a list of them on the left, and on the right the settings of the selected
 * one, or the form to add one.
 */
export function WorkspaceManager({ opened, onClose, ...content }: WorkspaceManagerProps) {
  const [preferencesOpened, setPreferencesOpened] = useState(false);
  const closable = onClose !== undefined;
  return (
    <>
      <Modal.Root
        size={760}
        padding={0}
        opened={opened}
        onClose={() => onClose?.()}
        closeOnClickOutside={closable}
        // Otherwise Escape closes this modal together with the preferences on top of it.
        closeOnEscape={closable && !preferencesOpened}
      >
        <Modal.Overlay />
        <Modal.Content>
          <Modal.Header className="workspace-manager-header">
            <Modal.Title>Workspaces</Modal.Title>
            <Group gap={4} wrap="nowrap">
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label="Preferences"
                onClick={() => setPreferencesOpened(true)}
              >
                <IconSettings size={18} />
              </ActionIcon>
              {/* The attribute keeps the focus from starting on the button for the preferences. */}
              {closable && <Modal.CloseButton data-autofocus aria-label="Close" />}
            </Group>
          </Modal.Header>
          <Modal.Body>
            <Content {...content} />
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
      {/* After the other modal, so that it goes on top of it. */}
      <PreferencesModal opened={preferencesOpened} onClose={() => setPreferencesOpened(false)} />
    </>
  );
}

function Content({ list, listFailed, refresh, currentName, notice }: ContentProps) {
  // The name of a workspace, null for the form, or undefined for the last opened workspace.
  const [picked, setPicked] = useState<string | null | undefined>(currentName);
  const listRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLAnchorElement>(null);

  const selected = picked === null ? undefined : (list?.find(({ name }) => name === picked) ?? list?.[0]);

  // In both cases the button that was clicked is gone, so the focus moves to what comes next.
  const handleAdded = async ({ name }: Workspace) => {
    await refresh();
    flushSync(() => setPicked(name));
    openRef.current?.focus();
  };
  const handleDeleted = async ({ name }: Workspace) => {
    // The page of a workspace that does not exist has nothing to show.
    if (name === currentName) return leaveWorkspace();
    await refresh();
    flushSync(() => setPicked(undefined));
    listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
  };

  return (
    <>
      {notice && (
        <Alert color="red" radius={0} role="alert">
          {notice}
        </Alert>
      )}
      <div className="workspace-manager">
        <nav ref={listRef} className="workspace-manager-list" aria-label="Workspaces">
          <NavLink
            component="button"
            // For when there is no button to close the modal.
            data-autofocus
            label="New workspace"
            leftSection={<IconPlus size={16} />}
            active={list && !selected}
            aria-current={(list && !selected) || undefined}
            onClick={() => setPicked(null)}
          />
          {list?.map(({ name, directory }) => (
            <NavLink
              key={name}
              component="button"
              label={name}
              description={directory}
              title={directory}
              noWrap
              active={name === selected?.name}
              aria-current={name === selected?.name || undefined}
              onClick={() => setPicked(name)}
            />
          ))}
        </nav>
        <div className="workspace-manager-content">
          {selected ? (
            // The key keeps what was going on in one workspace from carrying over to the next.
            <WorkspaceSettings
              key={selected.name}
              workspace={selected}
              isOpen={selected.name === currentName}
              openRef={openRef}
              onDeleted={() => handleDeleted(selected)}
            />
          ) : list ? (
            <AddWorkspace onAdded={handleAdded} />
          ) : (
            listFailed && (
              <Alert color="red" title="The server did not send the workspaces">
                <Button variant="default" onClick={refresh}>
                  Try again
                </Button>
              </Alert>
            )
          )}
        </div>
      </div>
    </>
  );
}
