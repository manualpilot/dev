import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useState } from "react";
import { api } from "../api.ts";
import { type FontWeight, getUiFontNames, type MonospaceFont, useLoadedFont } from "../fonts.ts";

/** How text looks in the editor or a terminal. */
export interface MonospaceStyle {
  family: MonospaceFont;
  /** In pixels. */
  size: number;
  weight: FontWeight;
}

interface PreferencesState {
  /** Undefined if the server did not send them. */
  preferences: Preferences | undefined;
  /** The fonts from the preferences, or others without those. */
  fonts: { editor: MonospaceStyle; terminal: MonospaceStyle };
  /** For when the server has sent them again. */
  update: (preferences: Preferences) => void;
}

/** The size that most text of the interface has as Mantine has it, in pixels. */
const UI_FONT_SIZE = 14;

const PreferencesContext = createContext<PreferencesState | null>(null);

export function usePreferences() {
  const state = useContext(PreferencesContext);
  if (!state) throw new Error("usePreferences needs a PreferencesProvider around it");
  return state;
}

/**
 * Keeps the preferences for what depends on them all the time. The children only show once these and the font of the
 * interface are there, so that they do not change right after.
 */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences | "failed">();

  useEffect(() => {
    api.preferences.get().then(({ data }) => setPreferences(data ?? "failed"));
  }, []);

  const known = preferences === "failed" ? undefined : preferences;
  const names = getUiFontNames(known?.["font.ui"] ?? "roboto");
  const text = useLoadedFont(preferences && names.text);
  const isReady = text !== undefined;
  const size = known?.["fontSize.ui"] ?? UI_FONT_SIZE;
  const weight = known?.["fontWeight.ui"] ?? "400";

  useLayoutEffect(() => {
    // The one before stays until the new one has loaded.
    if (text?.name !== names.text) return;
    const { style } = document.documentElement;
    style.setProperty("--font-ui", `"${names.text}", sans-serif`);
    style.setProperty("--font-ui-monospace", `"${names.monospace}", monospace`);
  }, [text, names.text, names.monospace]);

  useLayoutEffect(() => {
    const { style } = document.documentElement;
    // All sizes are relative to this. The browser can have another one than usual here, which still counts.
    style.fontSize = `${(size / UI_FONT_SIZE) * 100}%`;
    style.fontWeight = weight;
    style.setProperty("--font-ui-weight", weight);
  }, [size, weight]);

  if (!isReady) return null;

  const fonts = {
    editor: findMonospaceStyle(known, "editor"),
    terminal: findMonospaceStyle(known, "terminal"),
  };
  return (
    <PreferencesContext value={{ preferences: known, fonts, update: setPreferences }}>
      {children}
    </PreferencesContext>
  );
}

function findMonospaceStyle(
  preferences: Preferences | undefined,
  place: "editor" | "terminal",
): MonospaceStyle {
  return {
    family: preferences?.[`font.${place}`] ?? "jetbrains-mono",
    size: preferences?.[`fontSize.${place}`] ?? 14,
    weight: preferences?.[`fontWeight.${place}`] ?? "400",
  };
}
