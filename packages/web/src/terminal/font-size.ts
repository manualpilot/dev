/** How much of a pixel can be lost before it shows. */
const TOLERANCE = 0.05;

/**
 * Finds the size for a font, whose characters have this width at size 1. Both sizes are in pixels of the page. Restty
 * rounds the width to whole pixels of the screen. If that makes it less, it shrinks the characters to fit, and they lose
 * a row of pixels, often the lowest one. So this is the largest size without that, up to the one that is wanted.
 */
export function findFontSize(wanted: number, characterWidth: number, pixelRatio: number) {
  let size = Math.round(wanted * pixelRatio);
  while (size > 1 && characterWidth * size - Math.round(characterWidth * size) > TOLERANCE) size--;
  return size / pixelRatio;
}
