import moreCharacters from "@manualpilot/mp-dev-fonts/dejavu-sans-mono/DejaVuSansMono.ttf";
import emoji from "@manualpilot/mp-dev-fonts/noto-emoji/NotoEmoji-Regular.ttf";
import symbols from "@manualpilot/mp-dev-fonts/noto-sans-symbols/NotoSansSymbols-Regular.ttf";
import moreSymbols from "@manualpilot/mp-dev-fonts/noto-sans-symbols-2/NotoSansSymbols2-Regular.ttf";
import icons from "@manualpilot/mp-dev-fonts/symbols-nerd-font/SymbolsNerdFont-Regular.ttf";
import type { ResttyFontInput } from "restty";
import { BOLD, type FontWeight, MONOSPACE_FONTS, type MonospaceFont } from "../fonts.ts";

/**
 * The fonts of a terminal, which would come from a CDN otherwise. Each one is for the characters that those before it
 * do not have. Restty goes by the names, which tell it what is bold or italic. So what is not bold is always "Regular",
 * whatever its weight is.
 */
export function createFonts(font: MonospaceFont, weight: FontWeight): ResttyFontInput[] {
  const { name, files } = MONOSPACE_FONTS[font];
  const [regular, bold] = [files[weight], files[BOLD]];
  return [
    { url: regular.normal, name: `${name} Regular` },
    { url: bold.normal, name: `${name} Bold` },
    ...(regular.italic ? [{ url: regular.italic, name: `${name} Italic` }] : []),
    ...(bold.italic ? [{ url: bold.italic, name: `${name} Bold Italic` }] : []),
    { url: moreCharacters, name: "DejaVu Sans Mono" },
    { url: symbols, name: "Noto Sans Symbols" },
    { url: moreSymbols, name: "Noto Sans Symbols 2" },
    // With this name, Restty looks here first for icons, and fits them to the size of a character.
    { url: icons, name: "Symbols Nerd Font" },
    // With this name, Restty only looks here for which emoji there are, and draws those of the system, which have colors.
    { url: emoji, name: "Noto Color Emoji" },
  ];
}
