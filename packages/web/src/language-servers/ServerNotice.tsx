import { ActionIcon, Anchor, Button, CloseButton, Code, CopyButton, Stack, Text } from "@mantine/core";
import type { FileDocumentName } from "@manualpilot/mp-dev-server/documents";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { ToolchainPathField } from "../preferences/PathField.tsx";
import { usePreferences } from "../preferences/PreferencesProvider.tsx";
import { restartServer, useServerNotice } from "./servers.ts";
import "./ServerNotice.css";

const INSTALL_SOURCES = "rustup component add rust-src";

/** Tells why the language server of a file does not work, and what the user can do about that. */
export function ServerNotice({ name }: { name: FileDocumentName }) {
  const notice = useServerNotice(name);
  const { preferences, update } = usePreferences();
  if (!notice?.isOpen) return null;
  const { server, session, setOpen } = notice;
  return (
    <section className="server-notice" aria-label="Language server">
      <Stack gap="sm" align="flex-start">
        {server.error !== undefined && (
          <Text size="sm" c="red" role="alert">
            {server.error}
          </Text>
        )}
        {server.missing === "toolchain" && (
          <ol>
            <li>
              Install rustup from{" "}
              <Anchor inherit href="https://rustup.rs" target="_blank" rel="noreferrer">
                https://rustup.rs
              </Anchor>
            </li>
            <li>
              <Command>rustup default stable</Command>
            </li>
            <li>
              <Command>{INSTALL_SOURCES}</Command>
            </li>
          </ol>
        )}
        {server.missing === "rust-src" && <Command>{INSTALL_SOURCES}</Command>}
        {server.missing === "toolchain" && preferences && (
          <div className="server-notice-path">
            <ToolchainPathField label="Toolchain Path" preferences={preferences} onSaved={update} />
          </div>
        )}
        <Button size="compact-sm" variant="default" onClick={() => restartServer(session, server.id)}>
          Try Again
        </Button>
      </Stack>
      <CloseButton
        className="server-notice-close"
        size="sm"
        aria-label="Close"
        onClick={() => setOpen(false)}
      />
    </section>
  );
}

function Command({ children }: { children: string }) {
  return (
    <span className="server-notice-command">
      <Code>{children}</Code>
      <CopyButton value={children}>
        {({ copied, copy }) => (
          <ActionIcon size={18} variant="subtle" color="gray" aria-label={`Copy ${children}`} onClick={copy}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        )}
      </CopyButton>
    </span>
  );
}
