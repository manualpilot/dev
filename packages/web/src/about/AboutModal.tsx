import { ActionIcon, Anchor, Button, Group, Modal, Table, Text, Tooltip } from "@mantine/core";
import type { About } from "@manualpilot/mp-dev-server/about";
import { IconRefresh } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { DOCUMENTATION, REPOSITORY } from "./links.ts";
import { useUpdates } from "./useUpdates.ts";

interface AboutModalProps {
  opened: boolean;
  onClose: () => void;
}

/**
 * The modal with the version of the server, the latest release, which the service can install, and how much there is on
 * the server at the time that the modal opens.
 */
export function AboutModal({ opened, onClose }: AboutModalProps) {
  return (
    <Modal
      title="mp-dev"
      size={360}
      opened={opened}
      onClose={onClose}
      closeButtonProps={{ "aria-label": "Close" }}
    >
      <Details />
    </Modal>
  );
}

function Details() {
  const [about, setAbout] = useState<About>();
  const [failed, setFailed] = useState(false);
  const { updates, checking, problem, check, install } = useUpdates();

  useEffect(() => {
    api.about.get().then(({ data }) => (data ? setAbout(data) : setFailed(true)));
  }, []);

  const error = failed ? "The server did not send its details" : problem;
  const canInstall = updates?.isService && updates.isAvailable;
  // The rows are there while it loads too, so that the modal keeps its size.
  const rows = [
    ["Version", about && (about.version ?? "Development")],
    ["Commit", about && (about.commit?.slice(0, 7) ?? "Unknown")],
    ["Latest version", updates && (updates.latestVersion ?? "Unknown")],
    ["Last checked", updates && (updates.checkedAt === null ? "Never" : formatTime(updates.checkedAt))],
    ["Workspaces", about?.workspaces],
    ["Worktrees", about?.worktrees],
    ["Connected sessions", about?.connectedSessions],
    ["Open files", about?.openFiles],
    ["Open terminals", about?.openTerminals],
    ["Busy terminals", about?.busyTerminals],
  ];
  return (
    <>
      <Table horizontalSpacing={0}>
        <Table.Tbody>
          {rows.map(([name, value]) => (
            <Table.Tr key={name}>
              <Table.Th scope="row" fw="normal" c="dimmed">
                {name}
              </Table.Th>
              <Table.Td ta="right">{value}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {error && (
        <Text size="sm" c="red" role="alert" mt="md" style={{ overflowWrap: "anywhere" }}>
          {error}
        </Text>
      )}
      <Group justify="space-between" mt="md">
        <Group gap="md">
          <Anchor size="sm" href={REPOSITORY} target="_blank" rel="noreferrer">
            Repository
          </Anchor>
          <Anchor size="sm" href={DOCUMENTATION} target="_blank" rel="noreferrer">
            Documentation
          </Anchor>
        </Group>
        <Group gap={8}>
          <ActionIcon
            variant="default"
            size="input-sm"
            aria-label="Check for Updates"
            loading={checking}
            disabled={!updates || updates.isInstalling}
            onClick={check}
          >
            <IconRefresh size={18} />
          </ActionIcon>
          <Tooltip
            label="Auto update is only supported when running as a service"
            position="bottom"
            events={{ hover: true, focus: true, touch: true }}
            disabled={!updates || updates.isService}
          >
            {/* Without the disabled attribute, as a button that has it does not get the events for the tooltip. */}
            <Button
              data-disabled={!canInstall || undefined}
              aria-disabled={!canInstall}
              loading={updates?.isInstalling}
              onClick={canInstall ? install : undefined}
            >
              Update
            </Button>
          </Tooltip>
        </Group>
      </Group>
    </>
  );
}

function formatTime(time: number) {
  return new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
