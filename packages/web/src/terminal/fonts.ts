import emoji from "@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf";
import symbols from "@expo-google-fonts/noto-sans-symbols/400Regular/NotoSansSymbols_400Regular.ttf";
import moreCharacters from "dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf";
import type { ResttyFontInput } from "restty";
import { MONOSPACE_FONTS, type MonospaceFont } from "../fonts.ts";

/**
 * The fonts of a terminal, which would come from a CDN otherwise. Each one is for the characters that those before it
 * do not have. Restty goes by the names, which tell it what is bold or italic.
 */
export function createFonts(font: MonospaceFont): ResttyFontInput[] {
  const { name, files } = MONOSPACE_FONTS[font];
  return [
    { url: files.regular, name: `${name} Regular` },
    { url: files.bold, name: `${name} Bold` },
    ...(files.italic ? [{ url: files.italic, name: `${name} Italic` }] : []),
    ...(files.boldItalic ? [{ url: files.boldItalic, name: `${name} Bold Italic` }] : []),
    { url: moreCharacters, name: "DejaVu Sans Mono" },
    { url: symbols, name: "Noto Sans Symbols" },
    // With this name, Restty only looks here for which emoji there are, and draws those of the system, which have colors.
    { url: emoji, name: "Noto Color Emoji" },
  ];
}
