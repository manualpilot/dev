import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import "./CursorShape.css";

interface CursorShapeProps {
  /** Undefined without the preferences. */
  shape: Preferences["terminal.unfocusedCursorStyle"] | undefined;
  /** Whether it is next to a name, and not in text that it goes with. */
  isIcon?: boolean;
  isBlinking?: boolean;
}

/** A cursor as a terminal has it. */
export function CursorShape({ shape, isIcon, isBlinking }: CursorShapeProps) {
  return (
    <span
      className="cursor-shape"
      data-shape={shape}
      data-icon={isIcon || undefined}
      data-blinking={isBlinking || undefined}
      aria-hidden
    />
  );
}
