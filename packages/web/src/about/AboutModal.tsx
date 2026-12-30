import { ActionIcon, Button, Group, Modal, Text, Title, Tooltip } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import type { About } from "@manualpilot/mp-dev-server/about";
import type { Updates } from "@manualpilot/mp-dev-server/updates";
import { IconArrowUpRight, IconCheck, IconCopy } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { Logo } from "../logo/Logo.tsx";
import { DOCUMENTATION, REPOSITORY } from "./links.ts";
import { useUpdates } from "./useUpdates.ts";
import "./AboutModal.css";

interface AboutModalProps {
  opened: boolean;
  onClose: () => void;
}

/**
 * The modal with the version of the server, the latest release, which the service can install, and how much there is on
 * the server at the time that the modal opens.
 */
export function AboutModal({ opened, onClose }: AboutModalProps) {
  return (
    <Modal.Root size={460} opened={opened} onClose={onClose}>
      <Modal.Overlay />
      <Modal.Content>
        <Details />
      </Modal.Content>
    </Modal.Root>
  );
}

function Details() {
  const [about, setAbout] = useState<About>();
  const [failed, setFailed] = useState(false);
  const { updates, checking, problem, check, install } = useUpdates();

  useEffect(() => {
    api.about.get().then(({ data }) => (data ? setAbout(data) : setFailed(true)));
  }, []);

  const error = failed ? "The server did not send its details" : problem;
  const canInstall = updates?.isService && updates.isAvailable;
  // What depends on the server has its place while it loads too, so that the modal keeps its size.
  const counts = [
    ["Workspaces", about?.workspaces],
    ["Worktrees", about?.worktrees],
    ["Sessions", about?.connectedSessions],
    ["Open files", about?.openFiles],
    ["Terminals", about?.openTerminals],
    ["Busy", about?.busyTerminals],
  ] as const;
  return (
    <>
      <Modal.Header className="about-header">
        <Group gap={12} wrap="nowrap">
          <Logo size={40} />
          <div>
            <Modal.Title>mp-dev</Modal.Title>
            <Group className="about-build" gap={4}>
              {about && <Build version={about.version} commit={about.commit} />}
            </Group>
          </div>
        </Group>
        <Modal.CloseButton aria-label="Close" />
      </Modal.Header>
      <Modal.Body p={0}>
        <section className="about-section" aria-label="Updates">
          <Group justify="space-between" wrap="nowrap">
            <div>
              <Text size="sm" fw={500}>
                {updates ? describeLatest(updates) : "\u00a0"}
              </Text>
              <Text size="xs" c="dimmed">
                {updates ? describeCheck(updates) : "\u00a0"}
              </Text>
            </div>
            <Group gap={8} wrap="nowrap">
              <Button
                variant="default"
                size="xs"
                loading={checking}
                disabled={!updates || updates.isInstalling}
                onClick={check}
              >
                Refresh
              </Button>
              <Tooltip
                label="Auto update is only supported when running as a service"
                position="bottom"
                events={{ hover: true, focus: true, touch: true }}
                disabled={!updates || updates.isService}
              >
                {/* Without the disabled attribute, as a button that has it does not get the events for the tooltip. */}
                <Button
                  size="xs"
                  data-disabled={!canInstall || undefined}
                  aria-disabled={!canInstall}
                  loading={updates?.isInstalling}
                  onClick={canInstall ? install : undefined}
                >
                  Update
                </Button>
              </Tooltip>
            </Group>
          </Group>
          {error && (
            <Text size="sm" c="red" role="alert" mt="xs" style={{ overflowWrap: "anywhere" }}>
              {error}
            </Text>
          )}
        </section>
        <section className="about-section" aria-labelledby="about-runtime">
          <Title id="about-runtime" order={3} size="sm" mb="xs">
            Runtime & Workspace
          </Title>
          <dl className="about-counts">
            {counts.map(([name, count]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{count ?? "\u00a0"}</dd>
              </div>
            ))}
          </dl>
        </section>
        <Group className="about-section" gap={8}>
          <LinkButton href={REPOSITORY}>Repository</LinkButton>
          <LinkButton href={DOCUMENTATION}>Documentation</LinkButton>
        </Group>
      </Modal.Body>
    </>
  );
}

function Build({ version, commit }: Pick<About, "version" | "commit">) {
  const { copy, copied } = useClipboard();
  return (
    <>
      <Text size="xs" c="dimmed">
        {version === null ? "Development build" : `v${version}`} · {commit?.slice(0, 7) ?? "Unknown commit"}
      </Text>
      {commit && (
        <ActionIcon
          variant="subtle"
          color="gray"
          size="xs"
          aria-label={copied ? "Copied" : "Copy commit"}
          onClick={() => copy(commit)}
        >
          {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
        </ActionIcon>
      )}
    </>
  );
}

function LinkButton({ href, children }: { href: string; children: string }) {
  return (
    <Button
      component="a"
      href={href}
      target="_blank"
      rel="noreferrer"
      variant="default"
      size="xs"
      rightSection={<IconArrowUpRight size={14} />}
    >
      {children}
    </Button>
  );
}

function describeLatest({ version, latestVersion, isAvailable }: Updates) {
  if (latestVersion === null) return "Latest version unknown";
  // A development build has no version to compare with, so for that any release counts.
  return isAvailable || version === null ? `Update available: v${latestVersion}` : "Up to date";
}

function describeCheck({ checkedAt }: Updates) {
  return checkedAt === null ? "Never checked" : `Last checked ${formatTime(checkedAt)}`;
}

function formatTime(time: number) {
  return new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
