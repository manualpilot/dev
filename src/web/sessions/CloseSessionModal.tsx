import { Button, Group, Modal, Text } from "@mantine/core";
import type { Session } from "../../server/sessions.ts";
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

/** Asks whether to close a session that others have open, or to try again if the server failed. */
export function CloseSessionModal({ opened, stopped, onCancel, onConfirm }: CloseSessionModalProps) {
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
      {stopped?.problem === "failed" ? (
        <Text size="sm" c="red" role="alert">
          The server could not close the session
        </Text>
      ) : (
        <Text size="sm">{stopped && describeOthers(stopped.problem.others)}</Text>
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
