import { Group, getDefaultZIndex, Modal } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconPlugConnectedX } from "@tabler/icons-react";
import { useSharedDocument } from "./useSharedDocument.ts";

/** In milliseconds. The first try to connect again comes sooner, so a short interruption does not show. */
const DELAY = 1000;

/** Blurs the page, with any modals and menus, and keeps it from being used while the server cannot be reached. */
export function ConnectionWarning({ connected }: { connected: boolean }) {
  const [wasConnected] = useDebouncedValue(connected, DELAY);

  return (
    <Modal.Root
      opened={!connected && !wasConnected}
      onClose={() => { }}
      closeOnEscape={false}
      closeOnClickOutside={false}
      centered
      size="auto"
      zIndex={getDefaultZIndex("overlay")}
    >
      <Modal.Overlay blur={4} />
      {/* The attribute keeps Escape from closing a modal behind this one. */}
      <Modal.Content data-mantine-stop-propagation="true">
        <Modal.Header pr="md">
          <Modal.Title>
            <Group component="span" gap="xs" wrap="nowrap">
              <IconPlugConnectedX size={20} color="var(--mantine-color-red-6)" />
              Disconnected
            </Group>
          </Modal.Title>
        </Modal.Header>
      </Modal.Content>
    </Modal.Root>
  );
}

/** The warning for a page that has no documents. It opens one itself, only to know whether there is a connection. */
export function StandaloneConnectionWarning() {
  const layout = useSharedDocument("layout");
  return <ConnectionWarning connected={layout?.connected ?? true} />;
}
