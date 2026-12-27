import { Button, Group, Stack, Text, TextInput, Title } from "@mantine/core";
import type { Rejection, Workspace } from "@manualpilot/develop-server/workspaces";
import { type SubmitEvent, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { DirectoryInput } from "./DirectoryInput.tsx";

/** The form to add a workspace. The server checks what is filled in. */
export function AddWorkspace({ onAdded }: { onAdded: (workspace: Workspace) => Promise<void> }) {
  const [name, setName] = useState("");
  const [directory, setDirectory] = useState("");
  const [rejection, setRejection] = useState<Rejection | "failed">();
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const directoryRef = useRef<HTMLInputElement>(null);

  useEffect(() => nameRef.current?.focus(), []);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const { data, error } = await api.workspaces.post({ name, directory });
    if (data) {
      await onAdded(data);
      return;
    }
    setSaving(false);
    if (error.status === 400 || error.status === 409) {
      setRejection(error.value);
      (error.value.field === "name" ? nameRef : directoryRef).current?.focus();
    } else {
      setRejection("failed");
    }
  };

  const errorOf = (field: Rejection["field"]) =>
    rejection !== "failed" && rejection?.field === field && rejection.error;
  const inputProps = { autoComplete: "off", autoCapitalize: "off", spellCheck: false };

  return (
    <form onSubmit={submit}>
      <Stack>
        {/* The button is up here because the suggestions for the directory cover what is below the fields. */}
        <Group justify="space-between" wrap="nowrap">
          <Title order={3} size="h4">
            New workspace
          </Title>
          <Button type="submit" loading={saving} flex="none">
            Add workspace
          </Button>
        </Group>
        <TextInput
          {...inputProps}
          ref={nameRef}
          data-autofocus
          label="Name"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          error={errorOf("name")}
        />
        <DirectoryInput
          {...inputProps}
          ref={directoryRef}
          label="Directory"
          placeholder="~/project"
          value={directory}
          onChange={setDirectory}
          error={errorOf("directory")}
        />
        {rejection === "failed" && (
          <Text size="sm" c="red" role="alert">
            The server could not add the workspace
          </Text>
        )}
      </Stack>
    </form>
  );
}
