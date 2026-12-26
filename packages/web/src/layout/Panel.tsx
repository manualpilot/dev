import { Text } from "@mantine/core";
import type { ReactNode } from "react";
import "./Panel.css";

interface PanelProps {
  /** Names the panel itself, whatever it is showing. */
  label: string;
  children?: ReactNode;
}

/** The frame of a panel, which fills its pane. */
export function Panel({ label, children }: PanelProps) {
  return (
    <section className="panel" aria-label={label}>
      {children}
    </section>
  );
}

/** A title with scrollable content below it, for a panel without tabs. */
export function PanelContent({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <Text className="panel-title" size="xs" fw={600} c="dimmed" truncate>
        {title}
      </Text>
      <div className="panel-body">{children}</div>
    </>
  );
}
