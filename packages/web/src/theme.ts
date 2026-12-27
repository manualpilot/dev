import { createTheme } from "@mantine/core";

export const theme = createTheme({
  // The preferences have the fonts (see PreferencesProvider).
  fontFamily: "var(--font-ui, sans-serif)",
  fontFamilyMonospace: "var(--font-ui-monospace, monospace)",
  primaryColor: "gray",
  // Dark grey on a light page; on a dark one it has to be lighter to stand out from the background.
  primaryShade: { light: 8, dark: 6 },
  defaultRadius: "sm",
});
