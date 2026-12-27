import { Button, Group, Modal, Text } from "@mantine/core";
import { useState } from "react";
import { toName } from "../files/paths.ts";

interface DeleteFileModalProps {
  opened: boolean;
  /** What to delete, a file or a directory. */
  path: string;
  onCancel: () => void;
  /** Returns what went wrong, if anything. */
  onConfirm: () => Promise<string | undefined>;
}

/** Asks whether to delete a file, or a directory with all that is in it, and says so if that does not work. */
export function DeleteFileModal({ opened, path, onCancel, onConfirm }: DeleteFileModalProps) {
  return (
    <Modal
      title={`Delete ${toName(path)}?`}
      size="sm"
      centered
      withCloseButton={false}
      styles={{ title: { overflowWrap: "anywhere" } }}
      opened={opened}
      onClose={onCancel}
    >
      <DeleteFileForm onCancel={onCancel} onConfirm={onConfirm} />
    </Modal>
  );
}

function DeleteFileForm({ onCancel, onConfirm }: Pick<DeleteFileModalProps, "onCancel" | "onConfirm">) {
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string>();

  const confirm = async () => {
    setDeleting(true);
    setProblem(await onConfirm());
    setDeleting(false);
  };

  return (
    <>
      {problem !== undefined && (
        <Text size="sm" c="red" role="alert" style={{ overflowWrap: "anywhere" }}>
          {problem}
        </Text>
      )}
      <Group justify="flex-end" gap={8} mt="md">
        <Button variant="default" data-autofocus onClick={onCancel}>
          Cancel
        </Button>
        <Button color="red" loading={deleting} onClick={confirm}>
          Delete
        </Button>
      </Group>
    </>
  );
}
