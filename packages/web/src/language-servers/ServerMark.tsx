import { ActionIcon } from "@mantine/core";
import type { FileDocumentName } from "@manualpilot/mp-dev-server/documents";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useServerNotice } from "./servers.ts";

/** Shows that the language server of a file does not work, or not in full. It opens and closes what there is to tell. */
export function ServerMark({ name }: { name: FileDocumentName }) {
  const notice = useServerNotice(name);
  if (!notice) return null;
  const { server, isOpen, setOpen } = notice;
  return (
    <ActionIcon
      size={18}
      variant={isOpen ? "light" : "subtle"}
      color={server.state === "failed" ? "red" : "yellow"}
      aria-label="Language server"
      aria-expanded={isOpen}
      onClick={() => setOpen(!isOpen)}
    >
      <IconAlertTriangle size={14} />
    </ActionIcon>
  );
}
