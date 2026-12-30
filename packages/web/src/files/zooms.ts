import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { SharedStates, useSharedStates } from "../databases/shared-states.ts";
import type { TextDocumentName } from "./open-files.ts";

/** How large an image shows. */
interface Zoom {
  /** This is 1 for the size that it has itself. */
  scale: number;
  /** Whether the scale goes along with the size of the view, so that all of the image shows. */
  fits: boolean;
}

/** The scales that the buttons go through. */
const STEPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
const [MIN_SCALE, MAX_SCALE] = [0.05, 32];

/** In pixels, on each side of an image that fits. */
const MARGIN = 16;

/** The images that have shown in this window, also while their tab shows something else. */
const zooms = new SharedStates<TextDocumentName, Zoom>();

/** It is undefined until the image shows. */
export function useZoom(name: TextDocumentName) {
  return useSharedStates(zooms).get(name);
}

export function setZoom(name: TextDocumentName, zoom: Zoom) {
  zooms.set(name, zoom);
}

/** Forgets the images of a session other than these, as their tabs are closed. */
export function keepZooms(session: SessionDocumentName, names: readonly TextDocumentName[]) {
  for (const name of zooms.getAll().keys()) {
    if (name.startsWith(`${session}/`) && !names.includes(name)) zooms.set(name, undefined);
  }
}

/** The scale at which all of an image shows, without making it larger than it is. */
export function findFit(image: { width: number; height: number }, view: { width: number; height: number }) {
  const fit = Math.min((view.width - 2 * MARGIN) / image.width, (view.height - 2 * MARGIN) / image.height);
  // A view can be smaller than the margins.
  return Math.min(1, Math.max(fit, 0.01));
}

export function zoomIn(scale: number) {
  return STEPS.find((step) => step > scale) ?? scale;
}

export function zoomOut(scale: number) {
  return STEPS.findLast((step) => step < scale) ?? scale;
}

/** The scale after the wheel turns, or after two fingers move on a touchpad, which has many small steps. */
export function zoomByWheel(scale: number, { deltaY, deltaMode }: Pick<WheelEvent, "deltaY" | "deltaMode">) {
  // Some browsers count in lines.
  const distance = deltaMode === 0 ? deltaY : deltaY * 16;
  const zoomed = scale * Math.exp(-Math.max(-25, Math.min(distance, 25)) / 100);
  // One that fits can be past the limits already.
  return Math.max(Math.min(scale, MIN_SCALE), Math.min(zoomed, Math.max(scale, MAX_SCALE)));
}

/**
 * Finds where to scroll to when an image gets another size, so that what is at a point of the view stays there. All of
 * these are in one direction. An image that is smaller than the view is in the middle of it.
 */
export function keepInPlace(scroll: number, point: number, view: number, before: number, after: number) {
  const toStart = (size: number) => Math.max(0, (view - size) / 2);
  const place = (scroll + point - toStart(before)) / before;
  return Math.max(0, place * after + toStart(after) - point);
}
