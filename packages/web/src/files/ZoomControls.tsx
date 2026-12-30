import { ActionIcon, Button } from "@mantine/core";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import type { TextDocumentName } from "./open-files.ts";
import { setZoom, useZoom, zoomIn, zoomOut } from "./zooms.ts";

/** The buttons that zoom an image. The one with the scale switches between the size that fits and that of the image. */
export function ZoomControls({ name }: { name: TextDocumentName }) {
  const zoom = useZoom(name);
  if (!zoom) return;
  const { scale, fits } = zoom;
  const percentage = `${Math.round(scale * 100)}%`;
  return (
    <>
      <ActionIcon
        size={18}
        variant="subtle"
        color="gray"
        aria-label="Zoom out"
        onClick={() => setZoom(name, { scale: zoomOut(scale), fits: false })}
      >
        <IconMinus size={14} />
      </ActionIcon>
      <Button
        className="text-page-zoom"
        size="compact-xs"
        variant="subtle"
        aria-label={`Zoom: ${percentage}`}
        onClick={() => setZoom(name, fits ? { scale: 1, fits: false } : { scale, fits: true })}
      >
        {percentage}
      </Button>
      <ActionIcon
        size={18}
        variant="subtle"
        color="gray"
        aria-label="Zoom in"
        onClick={() => setZoom(name, { scale: zoomIn(scale), fits: false })}
      >
        <IconPlus size={14} />
      </ActionIcon>
    </>
  );
}
