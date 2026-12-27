import { ActionIcon, Button, Group, Modal, Table, Text, Tooltip } from "@mantine/core";
import type { Updates } from "@manualpilot/develop-server/updates";
import { IconRefresh } from "@tabler/icons-react";
import { useEffect, useEffectEvent, useState } from "react";
import { api } from "../api.ts";

/** How often to look whether an update is installed, in milliseconds. */
const INSTALL_INTERVAL = 1000;

interface UpdatesModalProps {
  opened: boolean;
  onClose: () => void;
}

/** The modal with the latest release, which the service can install. It looks for a new one if that is due. */
export function UpdatesModal({ opened, onClose }: UpdatesModalProps) {
  return (
    <Modal
      title="Check for Updates"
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
  const [updates, setUpdates] = useState<Updates>();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string>();

  const check = async () => {
    setChecking(true);
    setProblem(undefined);
    const { data, error } = await api.updates.check.post();
    setChecking(false);
    if (data) setUpdates(data);
    else setProblem(error.status === 502 ? error.value.error : "The server could not check for updates");
  };

  /** Shows how things are, and what comes of an update that is being installed. */
  const follow = async (data: Updates) => {
    setUpdates(data);
    if (data.isInstalling) setUpdates(await finishInstall(data));
  };

  const install = async () => {
    setProblem(undefined);
    const { data } = await api.updates.install.post();
    if (data) await follow(data);
    else setProblem("The server could not start the update");
  };

  const load = useEffectEvent(async () => {
    const { data } = await api.updates.get();
    if (!data) return setProblem("The server did not send its details");
    // It may have been started before, or in another window.
    await follow(data);
    if (data.isCheckDue && !data.isInstalling) await check();
  });
  useEffect(() => void load(), []);

  const error = problem ?? updates?.installError;
  const canInstall = updates?.isService && updates.isAvailable;
  // The rows are there while it loads too, so that the modal keeps its size.
  const rows = [
    ["Installed version", updates && (updates.version ?? "Development")],
    ["Latest version", updates && (updates.latestVersion ?? "Unknown")],
    ["Last checked", updates && (updates.checkedAt === null ? "Never" : formatTime(updates.checkedAt))],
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
      <Group justify="flex-end" gap={8} mt="md">
        <ActionIcon
          variant="default"
          size="input-sm"
          aria-label="Refresh"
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
    </>
  );
}

/**
 * Waits for the server to come back as another version, and then loads the page again, as that comes with the server.
 * This goes on when the modal closes. If the update was not installed, it returns how things are then.
 */
async function finishInstall({ version }: Updates): Promise<Updates> {
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, INSTALL_INTERVAL));
    const { data } = await api.updates.get();
    // The server is starting again.
    if (!data) continue;
    if (data.version !== version) window.location.reload();
    else if (!data.isInstalling) return data;
  }
}

function formatTime(time: number) {
  return new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
