import type { GhosttyTheme } from "restty";

/** The colors of the terminal in VS Code, which go with the themes of the editor. */
const COLORS = {
  light: {
    foreground: "#333333",
    selection: "#add6ff",
    // The eight colors that programs choose from, and then the bright ones.
    palette: [
      ...["#000000", "#cd3131", "#107c10", "#949800", "#0451a5", "#bc05bc", "#0598bc", "#555555"],
      ...["#666666", "#cd3131", "#14ce14", "#b5ba00", "#0451a5", "#bc05bc", "#0598bc", "#a5a5a5"],
    ],
  },
  dark: {
    foreground: "#cccccc",
    selection: "#264f78",
    palette: [
      ...["#000000", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5"],
      ...["#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#e5e5e5"],
    ],
  },
};

export type ColorScheme = keyof typeof COLORS;

/** Makes the theme for a terminal in an element, with the background that this has on the page. */
export function createTheme(scheme: ColorScheme, element: Element): GhosttyTheme {
  const { foreground, selection, palette } = COLORS[scheme];
  return {
    colors: {
      background: findBackground(element),
      foreground: parseHex(foreground),
      cursor: parseHex(foreground),
      selectionBackground: parseHex(selection),
      selectionForeground: "cell-foreground",
      palette: palette.map(parseHex),
    },
    raw: {},
  };
}

function parseHex(color: string) {
  const value = Number.parseInt(color.slice(1), 16);
  return { r: value >> 16, g: (value >> 8) & 0xff, b: value & 0xff };
}

/** Finds the color behind an element, which is that of the first one around it that has any. */
function findBackground(element: Element | null) {
  for (let current = element; current; current = current.parentElement) {
    const [r = 0, g = 0, b = 0, alpha = 1] =
      getComputedStyle(current)
        .backgroundColor.match(/[\d.]+/g)
        ?.map(Number) ?? [];
    if (alpha > 0) return { r, g, b };
  }
}
