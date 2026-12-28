import { ActionIcon, Anchor, CloseButton, Stack, Switch, Text, Tooltip } from "@mantine/core";
import type { Forward } from "@manualpilot/mp-dev-server/forwards";
import { IconArrowRight, IconExternalLink } from "@tabler/icons-react";
import { useState } from "react";
import { api } from "../api.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { AddForward } from "./AddForward.tsx";
import "./ForwardsView.css";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** The ports that the session makes public, and a form to add one. They are the same in every browser. */
export function ForwardsView() {
  const { name, forwards } = useCurrentSession();
  if (!forwards) return null;
  return (
    <Stack gap="sm">
      {forwards.length > 0 && (
        <ul className="forwards" aria-label="Forwarded ports">
          {forwards.map((forward) => (
            <ForwardItem key={forward.id} forward={forward} />
          ))}
        </ul>
      )}
      <AddForward session={name} />
    </Stack>
  );
}

function ForwardItem({ forward }: { forward: Forward }) {
  const { id, localPort, publicPort, enabled, isLocalUp } = forward;
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();

  const toggle = async (enabled: boolean) => {
    setSaving(true);
    const { error } = await api.forwards({ id }).patch({ enabled });
    setProblem(
      error ? (error.status === 409 ? error.value.error : "The server could not change this") : undefined,
    );
    setSaving(false);
  };
  // The list changes once the server says so.
  const remove = async () => {
    setSaving(true);
    const { error } = await api.forwards({ id }).delete();
    if (error) setProblem("The server could not remove this");
    setSaving(false);
  };

  const status = isLocalUp ? "Up" : "Down";
  const error = problem ?? forward.error;
  const url = enabled && !forward.error ? toPublicUrl(forward) : undefined;
  return (
    <li aria-label={`Port ${localPort}`}>
      <div className="forward">
        <Tooltip label={status}>
          <span className="forward-status" role="img" aria-label={status} data-up={isLocalUp || undefined} />
        </Tooltip>
        <div className="forward-ports">
          <Text size="sm">{localPort}</Text>
          <IconArrowRight size={14} aria-hidden />
          {url ? (
            <Anchor size="sm" href={url} target="_blank" rel="noreferrer">
              {publicPort}
            </Anchor>
          ) : (
            <Text size="sm" c="dimmed">
              {publicPort}
            </Text>
          )}
        </div>
        <div className="forward-controls">
          {url && (
            <ActionIcon
              component="a"
              href={url}
              target="_blank"
              rel="noreferrer"
              variant="subtle"
              color="gray"
              size="sm"
              aria-label={`Open port ${localPort}`}
            >
              <IconExternalLink size={14} />
            </ActionIcon>
          )}
          <Switch
            size="xs"
            aria-label={`Forward port ${localPort}`}
            checked={enabled}
            disabled={saving}
            onChange={(event) => toggle(event.currentTarget.checked)}
          />
          <CloseButton size="sm" aria-label={`Remove port ${localPort}`} disabled={saving} onClick={remove} />
        </div>
      </div>
      {error !== undefined && (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
      )}
    </li>
  );
}

/** The server listens on the public ports in the same way as on its own. */
function toPublicUrl({ localPort, publicPort }: Forward) {
  const { protocol, hostname } = window.location;
  // If both ports are the same, this leads straight to what listens there, without the TLS of the server.
  const isDirect = localPort === publicPort && LOCAL_HOSTS.includes(hostname);
  return `${isDirect ? "http:" : protocol}//${hostname}:${publicPort}`;
}
