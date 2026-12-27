import { Anchor, Group, Modal, Table, Text } from "@mantine/core";
import type { About } from "@manualpilot/develop-server/about";
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { DOCUMENTATION, REPOSITORY } from "./links.ts";

interface AboutModalProps {
  opened: boolean;
  onClose: () => void;
}

/** The modal with the version of the server, and how much there is on it at the time that the modal opens. */
export function AboutModal({ opened, onClose }: AboutModalProps) {
  return (
    <Modal
      title="Manualpilot Develop"
      size={360}
      opened={opened}
      onClose={onClose}
      closeButtonProps={{ "aria-label": "Close" }}
    >
      <Details />
      <Group gap="md" mt="md">
        <Anchor size="sm" href={REPOSITORY} target="_blank" rel="noreferrer">
          Repository
        </Anchor>
        <Anchor size="sm" href={DOCUMENTATION} target="_blank" rel="noreferrer">
          Documentation
        </Anchor>
      </Group>
    </Modal>
  );
}

function Details() {
  const [about, setAbout] = useState<About | "failed">();

  useEffect(() => {
    api.about.get().then(({ data }) => setAbout(data ?? "failed"));
  }, []);

  if (about === "failed") {
    return (
      <Text size="sm" c="red" role="alert">
        The server did not send its details
      </Text>
    );
  }
  // The rows are there while it loads too, so that the modal keeps its size.
  const rows = [
    ["Version", about && (about.version ?? "Development")],
    ["Commit", about && (about.commit?.slice(0, 7) ?? "Unknown")],
    ["Workspaces", about?.workspaces],
    ["Worktrees", about?.worktrees],
    ["Connected sessions", about?.connectedSessions],
    ["Open files", about?.openFiles],
    ["Open terminals", about?.openTerminals],
    ["Busy terminals", about?.busyTerminals],
  ];
  return (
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
  );
}
