import { Button, Group, Modal, Text } from "@mantine/core";
import { useRef } from "react";

/** A tab that did not close. */
export interface StoppedClose {
  id: string;
  title: string;
  /** What would be lost with it. */
  problem: string;
}

interface CloseTabModalProps {
  opened: boolean;
  /** What it is about. Undefined until there is something. */
  stopped: StoppedClose | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asks whether to close a tab with a terminal where a program runs, or with a file that cannot be saved. */
export function CloseTabModal({ opened, stopped, onCancel, onConfirm }: CloseTabModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      title={`Close ${stopped?.title}?`}
      size="sm"
      centered
      withCloseButton={false}
      styles={{ title: { overflowWrap: "anywhere" } }}
      opened={opened}
      onClose={onCancel}
    >
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        {stopped?.problem}
      </Text>
      <Group justify="flex-end" gap={8} mt="md">
        <Button ref={cancelRef} variant="default" data-autofocus onClick={onCancel}>
          Cancel
        </Button>
        <Button
          color="red"
          onClick={() => {
            // It can go on with the next tab, which is not to be closed by pressing the same key twice.
            cancelRef.current?.focus();
            onConfirm();
          }}
        >
          Close tab
        </Button>
      </Group>
    </Modal>
  );
}
