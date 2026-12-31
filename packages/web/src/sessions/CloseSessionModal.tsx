import { Button, Group, List, Modal, Stack, Text } from "@mantine/core";
import type { CloseObstacles, Session } from "@manualpilot/mp-dev-server/sessions";
import { useId } from "react";
import type { CloseProblem } from "./useSessions.ts";

/** A session that did not close. */
export interface StoppedClose {
  session: Session;
  problem: CloseProblem;
}

interface CloseSessionModalProps {
  opened: boolean;
  /** What it is about. Undefined until there is something. */
  stopped: StoppedClose | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asks whether to close a session if something stands in the way, or to try again if something went wrong. */
export function CloseSessionModal({ opened, stopped, onCancel, onConfirm }: CloseSessionModalProps) {
  const problem = stopped?.problem;
  return (
    <Modal
      title={`Close session ${stopped?.session.name}?`}
      size="sm"
      centered
      withCloseButton={false}
      styles={{ title: { overflowWrap: "anywhere" } }}
      opened={opened}
      onClose={onCancel}
    >
      {problem && "error" in problem ? (
        <Text size="sm" c="red" role="alert" style={{ overflowWrap: "anywhere" }}>
          {problem.error}
        </Text>
      ) : (
        problem && <Obstacles {...problem} />
      )}
      <Group justify="flex-end" gap={8} mt="md">
        <Button variant="default" data-autofocus onClick={onCancel}>
          Cancel
        </Button>
        <Button color="red" onClick={onConfirm}>
          Close session
        </Button>
      </Group>
    </Modal>
  );
}

/** What stands in the way of closing one or more sessions. */
export function Obstacles({ others, terminals, buffers, queries }: CloseObstacles) {
  return (
    <Stack gap="xs">
      {others > 0 && (
        <Text size="sm">{others === 1 ? "1 other is connected" : `${others} others are connected`}</Text>
      )}
      <Losses label="Terminals" names={terminals.map(describeTerminal)} />
      <Losses label="Buffers" names={buffers} />
      <Losses label="Queries" names={queries} />
    </Stack>
  );
}

/** A list of what would be lost, if there is something. */
function Losses({ label, names }: { label: string; names: readonly string[] }) {
  const labelId = useId();
  if (names.length === 0) return;
  return (
    <div>
      <Text id={labelId} size="sm" fw={500}>
        {label}
      </Text>
      <List size="sm" aria-labelledby={labelId} style={{ overflowWrap: "anywhere" }}>
        {names.map((name, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Two can be the same, and they do not change.
          <List.Item key={index}>{name}</List.Item>
        ))}
      </List>
    </div>
  );
}

/** Without a name of its own, the tab of a terminal has that of the program. */
function describeTerminal({ name = "", program }: CloseObstacles["terminals"][number]) {
  return name && name !== program ? `${name} (${program})` : program;
}
