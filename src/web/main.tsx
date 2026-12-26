// Mantine's layered CSS keeps our own unlayered CSS on top, whatever the import order.
import "@mantine/core/styles.layer.css";

import { MantineProvider } from "@mantine/core";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "./app.tsx";
import { theme } from "./theme.ts";

const element = document.getElementById("root");
if (!element) throw new Error("missing #root");

// Keep the React root across hot updates, and accept the ones no component handles. Without this,
// editing the theme or any file that imports @mantine/hooks reloads the page.
const root: Root = import.meta.hot.data.root ?? createRoot(element);
import.meta.hot.data.root = root;
import.meta.hot.accept();

root.render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <App />
    </MantineProvider>
  </StrictMode>,
);
