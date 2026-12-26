import { Badge, Center, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api } from "../api.ts";

const STATUS = {
  checking: { label: "Checking API", color: "gray" },
  online: { label: "API online", color: "green" },
  offline: { label: "API offline", color: "red" },
};

export function HomePage() {
  const [status, setStatus] = useState<keyof typeof STATUS>("checking");

  useEffect(() => {
    api.health.get().then(
      ({ error }) => setStatus(error ? "offline" : "online"),
      () => setStatus("offline"),
    );
  }, []);

  return (
    <Center h="100%">
      <Stack align="center" gap="xs">
        <Text c="dimmed">Main section</Text>
        <Badge variant="light" color={STATUS[status].color}>
          {STATUS[status].label}
        </Badge>
      </Stack>
    </Center>
  );
}
