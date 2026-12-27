import { Button, Center, Group, NumberInput, Stack, Text } from "@mantine/core";
import type { SessionDocumentName } from "@manualpilot/develop-server/documents";
import type { ForwardRejection } from "@manualpilot/develop-server/forwards";
import { IconArrowRight } from "@tabler/icons-react";
import { type SubmitEvent, useRef, useState } from "react";
import { api } from "../api.ts";

/** The form to forward a port. The server checks what is filled in. */
export function AddForward({ session }: { session: SessionDocumentName }) {
  // A field that is empty has "".
  const [localPort, setLocalPort] = useState<number | string>("");
  const [publicPort, setPublicPort] = useState<number | string>("");
  const [rejection, setRejection] = useState<ForwardRejection | "failed">();
  const [saving, setSaving] = useState(false);
  const localRef = useRef<HTMLInputElement>(null);
  const publicRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const ports = { localPort: Number(localPort), publicPort: Number(publicPort) };
    const { error } = await api.forwards.post({ session, ...ports });
    setSaving(false);
    if (!error) {
      setLocalPort("");
      setPublicPort("");
      setRejection(undefined);
      localRef.current?.focus();
    } else if (error.status === 409) {
      setRejection(error.value);
      (error.value.field === "localPort" ? localRef : publicRef).current?.focus();
    } else {
      setRejection("failed");
    }
  };

  const errorOf = (field: ForwardRejection["field"]) =>
    rejection !== "failed" && rejection?.field === field && rejection.error;
  const inputProps = {
    size: "xs",
    autoComplete: "off",
    hideControls: true,
    allowDecimal: false,
    allowNegative: false,
    flex: 1,
    miw: 0,
  } as const;

  return (
    <form onSubmit={submit}>
      <Stack gap="xs">
        <Group gap="xs" align="flex-start" wrap="nowrap">
          <NumberInput
            {...inputProps}
            ref={localRef}
            aria-label="Local port"
            placeholder="Local"
            value={localPort}
            onChange={setLocalPort}
            error={errorOf("localPort")}
          />
          {/* As high as the fields, as there can be an error below those. */}
          <Center h={30}>
            <IconArrowRight size={14} aria-hidden />
          </Center>
          <NumberInput
            {...inputProps}
            ref={publicRef}
            aria-label="Remote port"
            placeholder="Remote"
            value={publicPort}
            onChange={setPublicPort}
            error={errorOf("publicPort")}
          />
        </Group>
        <Button type="submit" size="xs" loading={saving}>
          Forward port
        </Button>
        {rejection === "failed" && (
          <Text size="xs" c="red" role="alert">
            The server could not forward this port
          </Text>
        )}
      </Stack>
    </form>
  );
}
