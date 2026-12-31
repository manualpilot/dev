import { Accordion, Group, Modal, Text } from "@mantine/core";
import type { License } from "@manualpilot/mp-dev-server/licenses";
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import "./LicensesModal.css";

interface LicensesModalProps {
  opened: boolean;
  onClose: () => void;
}

/** The modal with the licenses of the project and of all that it comes with. Each opens to show its text. */
export function LicensesModal({ opened, onClose }: LicensesModalProps) {
  return (
    <Modal
      title="Attributions"
      size={680}
      padding={0}
      classNames={{ header: "licenses-header" }}
      opened={opened}
      onClose={onClose}
      closeButtonProps={{ "aria-label": "Close" }}
    >
      <div className="licenses">
        <Licenses />
      </div>
    </Modal>
  );
}

function Licenses() {
  const [list, setList] = useState<readonly License[] | "failed">();

  useEffect(() => {
    api.licenses.get().then(({ data }) => setList(data ?? "failed"));
  }, []);

  if (list === "failed") {
    return (
      <Text size="sm" c="red" p="md" role="alert">
        The server did not send the attributions
      </Text>
    );
  }
  return (
    // More than one can be open, as the rest would move if another one closed.
    <Accordion multiple order={3} keepMounted={false} chevronSize={16}>
      {list?.map(({ name, version = "", license, text }) => (
        <Accordion.Item key={`${name}@${version}`} value={`${name}@${version}`}>
          <Accordion.Control>
            <Group justify="space-between" wrap="nowrap" pr="xs">
              <Text size="sm">
                {name}{" "}
                <Text span inherit c="dimmed">
                  {version}
                </Text>
              </Text>
              <Text size="sm" c="dimmed" ta="right">
                {license}
              </Text>
            </Group>
          </Accordion.Control>
          <Accordion.Panel>
            <pre className="licenses-text">{text}</pre>
          </Accordion.Panel>
        </Accordion.Item>
      ))}
    </Accordion>
  );
}
