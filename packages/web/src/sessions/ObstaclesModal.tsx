import { Button, Group, Modal } from "@mantine/core";
import type { CloseObstacles } from "@manualpilot/mp-dev-server/sessions";
import { Obstacles } from "./CloseSessionModal.tsx";

interface ObstaclesModalProps {
  title: string | undefined;
  /** What the button says that does it anyway. */
  confirm: string | undefined;
  opened: boolean;
  /** Undefined until there is something. */
  obstacles: CloseObstacles | undefined;
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asks whether to go on with something that ends what runs in one or more sessions. */
export function ObstaclesModal(props: ObstaclesModalProps) {
  const { title, confirm, opened, obstacles, saving, onCancel, onConfirm } = props;
  return (
    <Modal title={title} size="sm" centered withCloseButton={false} opened={opened} onClose={onCancel}>
      {obstacles && <Obstacles {...obstacles} />}
      <Group justify="flex-end" gap={8} mt="md">
        <Button variant="default" data-autofocus onClick={onCancel}>
          Cancel
        </Button>
        <Button color="red" loading={saving} onClick={onConfirm}>
          {confirm}
        </Button>
      </Group>
    </Modal>
  );
}
