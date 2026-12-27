import type { Preferences } from "@manualpilot/develop-server/preferences";
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useState } from "react";
import { api } from "../api.ts";
import { getUiFontNames, type MonospaceFont, useLoadedFont } from "../fonts.ts";

interface PreferencesState {
  /** Undefined if the server did not send them. */
  preferences: Preferences | undefined;
  /** The fonts from the preferences, or others without those. */
  fonts: { editor: MonospaceFont; terminal: MonospaceFont };
  /** For when the server has sent them again. */
  update: (preferences: Preferences) => void;
}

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

  useLayoutEffect(() => {
    // The one before stays until the new one has loaded.
    if (text !== names.text) return;
    const { style } = document.documentElement;
    style.setProperty("--font-ui", `"${names.text}", sans-serif`);
    style.setProperty("--font-ui-monospace", `"${names.monospace}", monospace`);
  }, [text, names.text, names.monospace]);

  if (!isReady) return null;

  const fonts = {
    editor: known?.["font.editor"] ?? "jetbrains-mono",
    terminal: known?.["font.terminal"] ?? "jetbrains-mono",
  } as const;
  return (
    <PreferencesContext value={{ preferences: known, fonts, update: setPreferences }}>
      {children}
    </PreferencesContext>
  );
}
