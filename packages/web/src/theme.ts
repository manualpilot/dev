import { createTheme, Menu } from "@mantine/core";

export const theme = createTheme({
  // The preferences have the fonts (see PreferencesProvider).
  fontFamily: "var(--font-ui, sans-serif)",
  fontFamilyMonospace: "var(--font-ui-monospace, monospace)",
  primaryColor: "gray",
  // Dark grey on a light page; on a dark one it has to be lighter to stand out from the background.
  primaryShade: { light: 8, dark: 6 },
  defaultRadius: "sm",
  components: {
    Menu: Menu.extend({
      defaultProps: {
        // A menu closes with a click anywhere else. There is no "mousedown" for one in a terminal, and what has a context
        // menu keeps that to itself for the right button.
        clickOutsideEvents: ["pointerdown", "keydown"],
        // Before what is clicked takes the focus, as the menu would take that back otherwise.
        clickOutsideCapture: true,
      },
    }),
  },
});
