import { useComputedColorScheme } from "@mantine/core";
import { findIcon } from "../worktree/icons.ts";
import type { View } from "./views.tsx";

interface ViewIconProps {
  icon: View["icon"];
  size: number;
  /** Whether it is on a filled button, which has white text on a light page too. */
  onFilled?: boolean;
}

/** The icon that stands for a view. Files have the same one as in the worktree. */
export function ViewIcon({ icon: Icon, size, onFilled = false }: ViewIconProps) {
  const pageScheme = useComputedColorScheme("light", { getInitialValueInEffect: false });
  const scheme = onFilled ? "dark" : pageScheme;
  if (!("fileName" in Icon)) return <Icon size={size} />;
  const { fileName } = Icon;
  return (
    <img
      src={findIcon({ name: fileName, path: fileName }, { isOpen: false, scheme })}
      alt=""
      width={size}
      height={size}
      draggable={false}
    />
  );
}
