import { createTheme } from "@mantine/core";

export const theme = createTheme({
  primaryColor: "gray",
  // Dark grey on a light page; on a dark one it has to be lighter to stand out from the background.
  primaryShade: { light: 8, dark: 6 },
  defaultRadius: "sm",
});
