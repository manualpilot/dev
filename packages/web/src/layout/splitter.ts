/** What all splitters of the page have in common. Their classes are in Workbench.css. */
export const splitterProps = {
  lineSize: 1,
  handleColor: "var(--mantine-color-default-border)",
  withHandle: false,
  step: "16px",
  shiftStep: "64px",
  // The built-in reset scales by the ratio of the defaults, which is wrong next to a flexible pane.
  resetOnDoubleClick: false,
  classNames: { pane: "workbench-pane", handle: "workbench-handle" },
} as const;
