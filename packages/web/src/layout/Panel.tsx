import { Text } from "@mantine/core";
import type { ReactNode } from "react";
import type { Side } from "./views.tsx";
import "./Panel.css";

interface PanelProps {
  /** Names the panel itself, whatever it is showing. */
  label: string;
  /** For a side panel. */
  side?: Side;
  children?: ReactNode;
}

/** The frame of a panel, which fills its pane. */
export function Panel({ label, side, children }: PanelProps) {
  return (
    <section className="panel" aria-label={label} data-view-area={side}>
      {children}
    </section>
  );
}

interface PanelContentProps {
  title: string;
  /** Goes at the right end of the title. */
  action?: ReactNode;
  /** Whether the content goes up to the edges of the panel. */
  fills: boolean;
  children?: ReactNode;
}

/** A title with scrollable content below it, for a panel without tabs. */
export function PanelContent({ title, action, fills, children }: PanelContentProps) {
  return (
    <>
      <div className="panel-title">
        <Text size="xs" fw={600} c="dimmed" truncate>
          {title}
        </Text>
        {action}
      </div>
      <div className="panel-body" data-fills={fills || undefined}>
        {children}
      </div>
    </>
  );
}
