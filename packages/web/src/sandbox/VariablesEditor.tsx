import { Button, CloseButton, Group, Stack, Text, TextInput } from "@mantine/core";
import { type SubmitEvent, useRef, useState } from "react";
import "./SandboxView.css";

type Answer = Promise<{ error: { status: unknown; value: unknown } | null }>;

interface VariablesEditorProps {
  /** The ones that there are. The server never sends their values. */
  names: readonly string[];
  /** The ones that the project needs, and that are not there. */
  missing?: readonly string[];
  onSet: (name: string, value: string) => Answer;
  onRemove: (name: string) => Answer;
}

/** A list of environment variables, and a form to add one or to give one another value. */
export function VariablesEditor({ names, missing = [], onSet, onRemove }: VariablesEditorProps) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);

  const send = async (request: Answer) => {
    setSaving(true);
    const { error } = await request;
    setSaving(false);
    setProblem(
      error
        ? error.status === 400
          ? (error.value as { error: string }).error
          : "The server could not save this"
        : undefined,
    );
    return !error;
  };
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    if (await send(onSet(name.trim(), value))) {
      setName("");
      setValue("");
    }
    nameRef.current?.focus();
  };

  const inputProps = {
    size: "xs",
    autoComplete: "off",
    autoCapitalize: "off",
    spellCheck: false,
    flex: 1,
    miw: 0,
  } as const;
  return (
    <form onSubmit={submit}>
      <Stack gap="xs">
        {names.length + missing.length > 0 && (
          <ul className="sandbox-list" aria-label="Variables">
            {names.map((name) => (
              <li key={name} className="sandbox-item">
                <Text size="sm" className="sandbox-name">
                  {name}
                </Text>
                <CloseButton
                  size="sm"
                  aria-label={`Remove ${name}`}
                  disabled={saving}
                  onClick={() => send(onRemove(name))}
                />
              </li>
            ))}
            {missing.map((name) => (
              <li key={name} className="sandbox-item">
                <Text size="sm" c="dimmed" className="sandbox-name">
                  {name}
                </Text>
                <Button
                  size="compact-xs"
                  variant="default"
                  aria-label={`Add ${name}`}
                  onClick={() => {
                    setName(name);
                    valueRef.current?.focus();
                  }}
                >
                  Add
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Group gap="xs" wrap="nowrap">
          <TextInput
            {...inputProps}
            ref={nameRef}
            aria-label="Variable name"
            placeholder="Name"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <TextInput
            {...inputProps}
            ref={valueRef}
            // The browser does not offer to keep it.
            type="password"
            autoComplete="new-password"
            aria-label="Variable value"
            placeholder="Value"
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        </Group>
        <Button type="submit" size="xs" disabled={!name.trim()} loading={saving}>
          Set variable
        </Button>
        {problem !== undefined && (
          <Text size="xs" c="red" role="alert">
            {problem}
          </Text>
        )}
      </Stack>
    </form>
  );
}
