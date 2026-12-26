import type { Preferences } from "@develop/server/preferences";
import { Modal, NavLink, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { GitPreferences } from "./GitPreferences.tsx";
import "./PreferencesModal.css";

const CATEGORIES = [{ name: "Git", Settings: GitPreferences }];

interface PreferencesModalProps {
  opened: boolean;
  onClose: () => void;
}

/** The modal with the preferences: their categories on the left, and on the right the settings in the selected one. */
export function PreferencesModal({ opened, onClose }: PreferencesModalProps) {
  return (
    <Modal
      title="Preferences"
      size={760}
      padding={0}
      classNames={{ header: "preferences-header" }}
      opened={opened}
      onClose={onClose}
      closeButtonProps={{ "aria-label": "Close" }}
    >
      <Content />
    </Modal>
  );
}

function Content() {
  const [preferences, setPreferences] = useState<Preferences | "failed">();
  const [selected, setSelected] = useState("Git");

  useEffect(() => {
    api.preferences.get().then(({ data }) => setPreferences(data ?? "failed"));
  }, []);

  return (
    <div className="preferences">
      <nav className="preferences-categories" aria-label="Categories">
        {CATEGORIES.map(({ name }) => (
          <NavLink
            key={name}
            component="button"
            label={name}
            active={name === selected}
            aria-current={name === selected || undefined}
            onClick={() => setSelected(name)}
          />
        ))}
      </nav>
      <div className="preferences-content">
        {preferences === "failed" ? (
          <Text size="sm" c="red" role="alert">
            The server did not send the preferences
          </Text>
        ) : (
          preferences &&
          CATEGORIES.map(
            ({ name, Settings }) =>
              name === selected && <Settings key={name} preferences={preferences} onSaved={setPreferences} />,
          )
        )}
      </div>
    </div>
  );
}
