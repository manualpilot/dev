import { ActionIcon, Button, CloseButton, Group, Stack, Switch, Text, Title, Tooltip } from "@mantine/core";
import type { SandboxStatus } from "@manualpilot/mp-dev-server/sandboxes";
import { IconAlertTriangle, IconCheck, IconX } from "@tabler/icons-react";
import { type ReactNode, useId, useState } from "react";
import { api } from "../api.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useWorkspaces } from "../workspaces/WorkspacesProvider.tsx";
import { PathsEditor } from "./PathsEditor.tsx";
import { describeTarget } from "./status.ts";
import { VariablesEditor } from "./VariablesEditor.tsx";
import "./SandboxView.css";

type Ask = Extract<SandboxStatus["asks"], { items: unknown }>["items"][number];
type Target = SandboxStatus["requests"][number];

const KINDS: Record<Ask["kind"], string> = {
  read: "Read",
  write: "Write",
  hosts: "Host",
  hostPorts: "Host port",
  forwards: "Forward",
  devices: "Device",
  memory: "Memory",
  processes: "Processes",
};

const WARNINGS: Record<NonNullable<Ask["warning"]>, string> = {
  credentials: "Has credentials",
  shared: "Programs outside of the sandbox can use this",
};

const FAILED = "The server could not change this";

/**
 * What the sandbox of the session could not connect to, what its project asks for, the paths that it can read, and the
 * variables of the session. It is the same in every browser.
 */
export function SandboxView() {
  const { name: session, sandbox } = useCurrentSession();
  const workspace = useWorkspaces().current.name;
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  if (!sandbox) return null;
  const { error, requests, rules, asks, hasApproved, variables, missing, isOutdated } = sandbox;
  const { paths, hasDefaultPaths } = sandbox;
  const sandboxApi = api.sandboxes({ session });

  /** What the view shows changes once the server says so. */
  const change = async (request: Promise<{ error: { status: unknown; value: unknown } | null }>) => {
    setSaving(true);
    const { error } = await request;
    setSaving(false);
    const value = error?.status === 409 ? (error.value as { error: string }).error : FAILED;
    setProblem(error ? value : undefined);
  };
  const decide = (target: Target, isAllowed: boolean) =>
    change(sandboxApi.rules.put({ ...toTarget(target), isAllowed }));

  return (
    <Stack gap="md">
      {[error, problem].map(
        (text) =>
          text !== undefined && (
            <Text key={text} size="sm" c="red" role="alert" style={{ overflowWrap: "anywhere" }}>
              {text}
            </Text>
          ),
      )}

      {isOutdated && (
        <Button size="xs" disabled={saving} onClick={() => change(sandboxApi.restart.post())}>
          Restart sandbox
        </Button>
      )}

      {("error" in asks || asks.items.length > 0 || hasApproved) && (
        <Section title="sandbox.json">
          {"error" in asks ? (
            <Text size="sm" c="red" role="alert" style={{ overflowWrap: "anywhere" }}>
              {asks.error}
            </Text>
          ) : (
            asks.items.length > 0 && (
              <>
                <ul className="sandbox-list" aria-label="sandbox.json">
                  {asks.items.map((ask) => (
                    <AskItem key={`${ask.kind} ${ask.value}`} ask={ask} />
                  ))}
                </ul>
                <Button
                  size="xs"
                  mt={4}
                  disabled={saving}
                  onClick={() => change(sandboxApi.approve.post({ version: asks.version }))}
                >
                  Approve
                </Button>
              </>
            )
          )}
          {hasApproved && (
            <Button
              size="xs"
              mt={4}
              variant="default"
              disabled={saving}
              onClick={() => change(sandboxApi.revoke.post())}
            >
              Revoke approval
            </Button>
          )}
        </Section>
      )}

      {requests.length > 0 && (
        <Section title="Requests">
          <ul className="sandbox-list" aria-label="Requests">
            {requests.map((target) => {
              const name = describeTarget(target);
              return (
                <li key={name} className="sandbox-item">
                  <Text size="sm" className="sandbox-name">
                    {name}
                  </Text>
                  <Group gap={4} wrap="nowrap">
                    <Tooltip label="Allow">
                      <ActionIcon
                        size="sm"
                        variant="light"
                        color="green"
                        aria-label={`Allow ${name}`}
                        disabled={saving}
                        onClick={() => decide(target, true)}
                      >
                        <IconCheck size={14} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Deny">
                      <ActionIcon
                        size="sm"
                        variant="light"
                        color="red"
                        aria-label={`Deny ${name}`}
                        disabled={saving}
                        onClick={() => decide(target, false)}
                      >
                        <IconX size={14} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {rules.length > 0 && (
        <Section title="Network">
          <ul className="sandbox-list" aria-label="Network">
            {rules.map((rule) => {
              const name = describeTarget(rule);
              return (
                <li key={name} className="sandbox-item">
                  <Text size="sm" className="sandbox-name">
                    {name}
                  </Text>
                  <Switch
                    size="xs"
                    aria-label={`Allow ${name}`}
                    checked={rule.isAllowed}
                    disabled={saving}
                    onChange={(event) => decide(rule, event.currentTarget.checked)}
                  />
                  <CloseButton
                    size="sm"
                    aria-label={`Forget ${name}`}
                    disabled={saving}
                    onClick={() => change(sandboxApi.rules.delete(toTarget(rule)))}
                  />
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Section title="Readable paths">
        <PathsEditor workspace={workspace} paths={paths} isDefault={hasDefaultPaths} />
      </Section>

      <Section title="Variables">
        <VariablesEditor
          names={variables}
          missing={missing}
          onSet={(variable, value) => sandboxApi.variables({ variable }).put({ value })}
          onRemove={(variable) => sandboxApi.variables({ variable }).delete()}
        />
      </Section>
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <Title id={id} order={3} size="xs" mb={4}>
        {title}
      </Title>
      {children}
    </section>
  );
}

function AskItem({ ask: { kind, value, warning } }: { ask: Ask }) {
  return (
    <li className="sandbox-item">
      <Text size="sm" className="sandbox-name">
        <Text span inherit c="dimmed">
          {KINDS[kind]}
        </Text>{" "}
        {value || "No limit"}
      </Text>
      {warning && (
        <Tooltip label={WARNINGS[warning]}>
          <span className="sandbox-warning" role="img" aria-label={WARNINGS[warning]}>
            <IconAlertTriangle size={16} />
          </span>
        </Tooltip>
      )}
    </li>
  );
}

/** A rule also says whether it is allowed. */
function toTarget({ protocol, host, port }: Target): Target {
  return { protocol, host, port };
}
