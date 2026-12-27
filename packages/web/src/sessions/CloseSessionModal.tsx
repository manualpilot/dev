import { Button, Group, Modal, Text } from "@mantine/core";
import type { Session } from "@manualpilot/develop-server/sessions";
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

/** Asks whether to close a session that others have open, or to try again if something went wrong. */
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
        <Text size="sm">{problem && describeOthers(problem.others)}</Text>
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

function describeOthers(count: number) {
  return count === 1 ? "1 other is connected" : `${count} others are connected`;
}
