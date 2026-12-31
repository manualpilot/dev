import { Button, Group, Text, Title } from "@mantine/core";
import type { CloseObstacles } from "@manualpilot/mp-dev-server/sessions";
import type { Workspace } from "@manualpilot/mp-dev-server/workspaces";
import { type MouseEvent, type ReactNode, type Ref, useState } from "react";
import { api } from "../api.ts";
import { SandboxSettings } from "../sandbox/SandboxSettings.tsx";
import { ObstaclesModal } from "../sessions/ObstaclesModal.tsx";

interface WorkspaceSettingsProps {
  workspace: Workspace;
  /** Whether this is the page of the workspace. */
  isOpen: boolean;
  /** Gets the link to the workspace's page. */
  openRef: Ref<HTMLAnchorElement>;
  onDeleted: () => Promise<void> | void;
}

/** Everything about one workspace. New settings go in a section of their own, before the one to delete it. */
export function WorkspaceSettings({ workspace, isOpen, openRef, onDeleted }: WorkspaceSettingsProps) {
  const { name, directory } = workspace;
  return (
    <>
      <Group justify="space-between" wrap="nowrap">
        <Title order={3} size="h4" lineClamp={1} title={name}>
          {name}
        </Title>
        <OpenWorkspace ref={openRef} name={name} isOpen={isOpen} />
      </Group>

      <Section title="Directory">
        <Text size="sm" ff="monospace" style={{ overflowWrap: "anywhere" }}>
          {directory}
        </Text>
      </Section>

      <Section title="Sandbox">
        <SandboxSettings workspace={name} />
      </Section>

      <Section title="Delete workspace">
        <DeleteWorkspace name={name} onDeleted={onDeleted} />
      </Section>
    </>
  );
}

interface OpenWorkspaceProps {
  ref: Ref<HTMLAnchorElement>;
  name: string;
  isOpen: boolean;
}

/**
 * The link to the page of a workspace. One that is open closes and opens again, with new sandboxes in place of those that
 * are from before a change.
 */
function OpenWorkspace({ ref, name, isOpen }: OpenWorkspaceProps) {
  // What the modal is about stays the same while it fades out.
  const [obstacles, setObstacles] = useState<CloseObstacles>();
  const [modalOpened, setModalOpened] = useState(false);
  const [opening, setOpening] = useState(false);
  const path = `/${name}`;

  const openAgain = async (force: boolean) => {
    setOpening(true);
    const { error } = await api.workspaces({ name }).sandbox.restart.post({ force });
    // Whatever else is wrong, the page says once it loads.
    if (error?.status !== 409) return window.location.assign(path);
    setOpening(false);
    setObstacles(error.value);
    setModalOpened(true);
  };
  const handleClick = (event: MouseEvent) => {
    // With one of these, the browser opens it in another tab or window.
    if (!isOpen || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openAgain(false);
  };

  return (
    <>
      <Button ref={ref} component="a" href={path} loading={opening} onClick={handleClick} flex="none">
        Open
      </Button>
      <ObstaclesModal
        title="Restart sandbox?"
        confirm="Restart sandbox"
        opened={modalOpened}
        obstacles={obstacles}
        saving={opening}
        onCancel={() => setModalOpened(false)}
        onConfirm={() => openAgain(true)}
      />
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="workspace-section">
      <Title order={4} size="sm" mb={8}>
        {title}
      </Title>
      {children}
    </section>
  );
}

function DeleteWorkspace({ name, onDeleted }: { name: string; onDeleted: () => Promise<void> | void }) {
  const [step, setStep] = useState<"idle" | "confirm" | "deleting">("idle");
  const [failed, setFailed] = useState(false);

  const remove = async () => {
    setStep("deleting");
    const { error } = await api.workspaces({ name }).delete();
    // With a 404, another window was first.
    if (error && error.status !== 404) {
      setFailed(true);
      setStep("idle");
      return;
    }
    await onDeleted();
  };

  return (
    <>
      <Group gap={8}>
        {/* The same button in both steps, so that it keeps the focus, and a double click deletes nothing. */}
        <Button
          variant={step === "idle" ? "light" : "default"}
          color="red"
          disabled={step === "deleting"}
          onClick={() => {
            setFailed(false);
            setStep(step === "idle" ? "confirm" : "idle");
          }}
        >
          {step === "idle" ? "Delete…" : "Cancel"}
        </Button>
        {step !== "idle" && (
          <Button color="red" loading={step === "deleting"} onClick={remove}>
            Delete {name}
          </Button>
        )}
      </Group>
      {failed && (
        <Text size="sm" c="red" mt={8} role="alert">
          The server could not delete the workspace
        </Text>
      )}
    </>
  );
}
