import { Button, Stack, Switch, Text } from "@mantine/core";
import type { SandboxSettings as Settings } from "@manualpilot/mp-dev-server/sandboxes";
import type { CloseObstacles } from "@manualpilot/mp-dev-server/sessions";
import { useEffect, useState } from "react";
import { api, WINDOW_ID } from "../api.ts";
import { ObstaclesModal } from "../sessions/ObstaclesModal.tsx";
import { PathsEditor } from "./PathsEditor.tsx";
import { VariablesEditor } from "./VariablesEditor.tsx";

const FAILED = "The server could not save this";

/** What would be lost with a change. */
interface Question {
  action: keyof typeof QUESTIONS;
  obstacles: CloseObstacles;
}

const QUESTIONS = {
  "turn on": { title: "Turn on the sandbox?", confirm: "Close all sessions" },
  "turn off": { title: "Turn off the sandbox?", confirm: "Close all sessions" },
  restart: { title: "Restart sandbox?", confirm: "Restart sandbox" },
} as const;

/** Whether the sessions of a workspace have sandboxes, and what of the user's own those get. */
export function SandboxSettings({ workspace }: { workspace: string }) {
  const [settings, setSettings] = useState<Settings | "failed">();
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  // What the modal is about stays the same while it fades out.
  const [question, setQuestion] = useState<Question>();
  const [modalOpened, setModalOpened] = useState(false);
  const sandboxApi = api.workspaces({ name: workspace }).sandbox;

  useEffect(() => {
    api
      .workspaces({ name: workspace })
      .sandbox.get()
      .then(({ data }) => setSettings(data ?? "failed"));
  }, [workspace]);

  if (settings === undefined) return null;
  if (settings === "failed") {
    return (
      <Text size="sm" c="red" role="alert">
        The server did not send the settings
      </Text>
    );
  }
  const { isEnabled, paths, isDefault, variables, isOutdated } = settings;

  /** Asks before anything is lost. Without that, or once the user agrees, it happens. */
  const change = async (action: Question["action"], force: boolean) => {
    setSaving(true);
    const { data, error } = await (action === "restart"
      ? sandboxApi.restart.post({ force })
      : sandboxApi.put({ isEnabled: action === "turn on", window: WINDOW_ID, force }));
    setSaving(false);
    if (data) setSettings(data);
    const value = error?.status === 409 ? error.value : undefined;
    const isStopped = value !== undefined && "others" in value;
    if (isStopped) setQuestion({ action, obstacles: value });
    setModalOpened(isStopped);
    setProblem(error && !isStopped ? (value && "error" in value ? value.error : FAILED) : undefined);
  };
  /** The answer to a change of a variable has all settings. */
  const keep = async <T extends { data: Settings | null }>(request: Promise<T>) => {
    const answer = await request;
    if (answer.data) setSettings(answer.data);
    return answer;
  };

  return (
    <Stack gap="md">
      <Switch
        label="Run sessions in a sandbox"
        checked={isEnabled}
        disabled={saving}
        onChange={(event) => change(event.currentTarget.checked ? "turn on" : "turn off", false)}
        error={problem && <span role="alert">{problem}</span>}
      />
      {isEnabled && (
        <>
          <div>
            <Text size="sm" fw={500} mb={4}>
              Readable paths
            </Text>
            <PathsEditor workspace={workspace} paths={paths} isDefault={isDefault} onSaved={setSettings} />
            {isOutdated && (
              <Button size="xs" mt="xs" loading={saving} onClick={() => change("restart", false)}>
                Restart sandbox
              </Button>
            )}
          </div>
          <div>
            <Text size="sm" fw={500} mb={4}>
              Variables
            </Text>
            <VariablesEditor
              names={variables}
              onSet={(variable, value) => keep(sandboxApi.variables({ variable }).put({ value }))}
              onRemove={(variable) => keep(sandboxApi.variables({ variable }).delete())}
            />
          </div>
        </>
      )}
      <ObstaclesModal
        title={question && QUESTIONS[question.action].title}
        confirm={question && QUESTIONS[question.action].confirm}
        opened={modalOpened}
        obstacles={question?.obstacles}
        saving={saving}
        onCancel={() => setModalOpened(false)}
        onConfirm={() => question && change(question.action, true)}
      />
    </Stack>
  );
}
