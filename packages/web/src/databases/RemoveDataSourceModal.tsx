import { Button, Group, Modal, Text } from "@mantine/core";
import { useState } from "react";

interface RemoveDataSourceModalProps {
  opened: boolean;
  name: string;
  onCancel: () => void;
  /** Returns whether it worked. */
  onConfirm: () => Promise<boolean>;
}

/** Asks whether to remove a data source, as it goes from every session, with the texts of their queries. */
export function RemoveDataSourceModal({ opened, name, onCancel, onConfirm }: RemoveDataSourceModalProps) {
  return (
    <Modal
      title={`Remove ${name}?`}
      size="sm"
      centered
      withCloseButton={false}
      styles={{ title: { overflowWrap: "anywhere" } }}
      opened={opened}
      onClose={onCancel}
    >
      <RemoveDataSourceForm onCancel={onCancel} onConfirm={onConfirm} />
    </Modal>
  );
}

function RemoveDataSourceForm({
  onCancel,
  onConfirm,
}: Pick<RemoveDataSourceModalProps, "onCancel" | "onConfirm">) {
  const [step, setStep] = useState<"asking" | "removing" | "failed">("asking");
  return (
    <>
      {step === "failed" && (
        <Text size="sm" c="red" role="alert">
          The server could not remove this
        </Text>
      )}
      <Group justify="flex-end" gap={8} mt="md">
        <Button variant="default" data-autofocus onClick={onCancel}>
          Cancel
        </Button>
        <Button
          color="red"
          loading={step === "removing"}
          onClick={async () => {
            setStep("removing");
            if (!(await onConfirm())) setStep("failed");
          }}
        >
          Remove
        </Button>
      </Group>
    </>
  );
}
