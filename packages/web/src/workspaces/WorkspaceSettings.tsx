import { Button, Group, Text, Title } from "@mantine/core";
import type { Workspace } from "@manualpilot/develop-server/workspaces";
import { type ReactNode, type Ref, useState } from "react";
import { api } from "../api.ts";

interface WorkspaceSettingsProps {
  workspace: Workspace;
  /** Gets the link to the workspace's page. */
  openRef: Ref<HTMLAnchorElement>;
  onDeleted: () => Promise<void> | void;
}

/** Everything about one workspace. New settings go in a section of their own, before the one to delete it. */
export function WorkspaceSettings({ workspace, openRef, onDeleted }: WorkspaceSettingsProps) {
  const { name, directory } = workspace;
  return (
    <>
      <Group justify="space-between" wrap="nowrap">
        <Title order={3} size="h4" lineClamp={1} title={name}>
          {name}
        </Title>
        <Button ref={openRef} component="a" href={`/${name}`} flex="none">
          Open
        </Button>
      </Group>

      <Section title="Directory">
        <Text size="sm" ff="monospace" style={{ overflowWrap: "anywhere" }}>
          {directory}
        </Text>
      </Section>

      <Section title="Delete workspace">
        <DeleteWorkspace name={name} onDeleted={onDeleted} />
      </Section>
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
