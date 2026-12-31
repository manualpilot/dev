import { Button, Group, Modal, Text } from "@mantine/core";

/** Something that did not work. */
export interface FileProblem {
  title: string;
  problem: string;
}

interface FileProblemModalProps {
  opened: boolean;
  /** Undefined until there is something. */
  failed: FileProblem | undefined;
  onClose: () => void;
}

/** Says why a file or directory did not move, or was not copied, uploaded or downloaded, or why an image was not pasted. */
export function FileProblemModal({ opened, failed, onClose }: FileProblemModalProps) {
  return (
    <Modal
      title={failed?.title}
      size="sm"
      centered
      withCloseButton={false}
      styles={{ title: { overflowWrap: "anywhere" } }}
      opened={opened}
      onClose={onClose}
    >
      <Text size="sm" role="alert" style={{ overflowWrap: "anywhere" }}>
        {failed?.problem}
      </Text>
      <Group justify="flex-end" mt="md">
        <Button variant="default" data-autofocus onClick={onClose}>
          Close
        </Button>
      </Group>
    </Modal>
  );
}
