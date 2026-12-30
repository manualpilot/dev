import { Text } from "@mantine/core";
import type { ReactNode } from "react";
import "./TextPage.css";

interface PageWithBarProps {
  /** The path of a file, or the name of a buffer. */
  label: string;
  /** What the bar has on the right. */
  actions: ReactNode;
  children: ReactNode;
}

/** A file or a buffer, below a bar that tells which one it is. */
export function PageWithBar({ label, actions, children }: PageWithBarProps) {
  return (
    <div className="text-page">
      {/* Not in the view itself, which would take the focus from a selection in it. */}
      <div className="text-page-bar">
        <Text size="xs" c="dimmed" truncate title={label}>
          {label}
        </Text>
        <div className="text-page-actions">{actions}</div>
      </div>
      {children}
    </div>
  );
}
