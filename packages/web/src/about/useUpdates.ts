import type { Updates } from "@manualpilot/mp-dev-server/updates";
import { useEffect, useEffectEvent, useState } from "react";
import { api } from "../api.ts";

/** How often to look whether an update is installed, in milliseconds. */
const INSTALL_INTERVAL = 1000;

/** The latest release, which the service can install. It looks for a new one if that is due. */
export function useUpdates() {
  const [updates, setUpdates] = useState<Updates>();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string>();

  const check = async () => {
    setChecking(true);
    setProblem(undefined);
    const { data, error } = await api.updates.check.post();
    setChecking(false);
    if (data) setUpdates(data);
    else setProblem(error.status === 502 ? error.value.error : "The server could not check for updates");
  };

  /** Shows how things are, and what comes of an update that is being installed. */
  const follow = async (data: Updates) => {
    setUpdates(data);
    if (data.isInstalling) setUpdates(await finishInstall(data));
  };

  const install = async () => {
    setProblem(undefined);
    const { data } = await api.updates.install.post();
    if (data) await follow(data);
    else setProblem("The server could not start the update");
  };

  const load = useEffectEvent(async () => {
    const { data } = await api.updates.get();
    if (!data) return setProblem("The server did not send its details");
    // It may have been started before, or in another window.
    await follow(data);
    if (data.isCheckDue && !data.isInstalling) await check();
  });
  useEffect(() => void load(), []);

  return { updates, checking, problem: problem ?? updates?.installError, check, install };
}

/**
 * Waits for the server to come back as another version, and then loads the page again, as that comes with the server.
 * This goes on when the modal closes. If the update was not installed, it returns how things are then.
 */
async function finishInstall({ version }: Updates): Promise<Updates> {
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, INSTALL_INTERVAL));
    const { data } = await api.updates.get();
    // The server is starting again.
    if (!data) continue;
    if (data.version !== version) window.location.reload();
    else if (!data.isInstalling) return data;
  }
}
