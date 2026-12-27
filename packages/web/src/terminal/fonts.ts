import regular from "@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf";
import italic from "@expo-google-fonts/jetbrains-mono/400Regular_Italic/JetBrainsMono_400Regular_Italic.ttf";
import bold from "@expo-google-fonts/jetbrains-mono/700Bold/JetBrainsMono_700Bold.ttf";
import boldItalic from "@expo-google-fonts/jetbrains-mono/700Bold_Italic/JetBrainsMono_700Bold_Italic.ttf";
import emoji from "@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf";
import symbols from "@expo-google-fonts/noto-sans-symbols/400Regular/NotoSansSymbols_400Regular.ttf";
import moreCharacters from "dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf";
import type { ResttyFontInput } from "restty";

/**
 * The fonts of the terminal, which would come from a CDN otherwise. Each one is for the characters that those before it
 * do not have. Restty goes by the names, which tell it what is bold or italic.
 */
export const FONTS: ResttyFontInput[] = [
  { url: regular, name: "JetBrains Mono Regular" },
  { url: bold, name: "JetBrains Mono Bold" },
  { url: italic, name: "JetBrains Mono Italic" },
  { url: boldItalic, name: "JetBrains Mono Bold Italic" },
  { url: moreCharacters, name: "DejaVu Sans Mono" },
  { url: symbols, name: "Noto Sans Symbols" },
  // With this name, Restty only looks here for which emoji there are, and draws those of the system, which have colors.
  { url: emoji, name: "Noto Color Emoji" },
];
