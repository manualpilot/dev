import { useDrag } from "@mantine/hooks";
import type { editor } from "modern-monaco/editor-core";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { passFocus } from "./focus.ts";
import type { TextDocumentName } from "./open-files.ts";
import { Failure } from "./placeholders.tsx";
import { getViewState, updateViewState } from "./view-states.ts";
import { findFit, keepInPlace, setZoom, useZoom, zoomByWheel } from "./zooms.ts";
import "./ImageView.css";

interface ImageViewProps {
  name: TextDocumentName;
  /** A data URI. */
  src: string;
  title: string;
}

/** Shows an image in the middle, or a part of it to scroll in if it is larger than the view, also by dragging it. */
export function ImageView(props: ImageViewProps) {
  const [failed, setFailed] = useState<string>();
  // The next one can be fine.
  if (failed === props.src) return <Failure>The browser cannot show this image</Failure>;
  return <Canvas {...props} onError={() => setFailed(props.src)} />;
}

interface SvgPreviewProps extends Omit<ImageViewProps, "src"> {
  model: editor.ITextModel;
}

/** Shows what the text of an SVG looks like, also while it changes in another window. */
export function SvgPreview({ model, ...props }: SvgPreviewProps) {
  const [text, setText] = useState(() => model.getValue());
  useEffect(() => {
    const update = () => setText(model.getValue());
    update();
    const listener = model.onDidChangeContent(update);
    return () => listener.dispose();
  }, [model]);
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text.toWellFormed())}`;
  return <ImageView {...props} src={src} />;
}

function Canvas({ name, src, title, onError }: ImageViewProps & { onError: () => void }) {
  const viewRef = useRef<HTMLDivElement>(null);
  /** The size that the image has itself, once it has loaded. */
  const [size, setSize] = useState<{ width: number; height: number }>();
  const { scale, fits } = useZoom(name) ?? { scale: 1, fits: true };
  /**
   * What showed before the scale changed, or the last time. The browser already scrolls to another place when the image
   * gets smaller.
   */
  const shownRef = useRef({ scale, ...(getViewState(name).scroll ?? { left: 0, top: 0 }) });
  /** The point of the view that stays where it is when the scale changes, if that is not the middle. */
  const pointRef = useRef<{ x: number; y: number }>(undefined);
  /** Whether the image is larger than the view. */
  const [overflows, setOverflows] = useState(false);

  const { ref: imageRef, active: isDragged } = useDrag(
    ({ first, delta: [x, y], event }) => {
      // A touch scrolls by itself.
      if (event.pointerType === "touch") return;
      // What is around the view does not notice the mouse.
      if (first) (event.target as Element).setPointerCapture(event.pointerId);
      viewRef.current?.scrollBy({ left: -x, top: -y, behavior: "instant" });
    },
    { enabled: overflows },
  );

  useEffect(() => {
    const view = viewRef.current;
    const image = view?.firstElementChild;
    if (!view || !image) return;
    const observer = new ResizeObserver(() =>
      setOverflows(view.scrollWidth > view.clientWidth || view.scrollHeight > view.clientHeight),
    );
    observer.observe(view);
    observer.observe(image);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !size || !fits) return;
    const observer = new ResizeObserver(() => {
      // With the room of the scroll bars, which are gone once it fits.
      const [width, height] = [view.offsetWidth, view.offsetHeight];
      if (width > 0 && height > 0) setZoom(name, { scale: findFit(size, { width, height }), fits: true });
    });
    observer.observe(view, { box: "border-box" });
    return () => observer.disconnect();
  }, [name, size, fits]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !size) return;
    const { clientWidth, clientHeight } = view;
    const { scale: before, left, top } = shownRef.current;
    const { x, y } = pointRef.current ?? { x: clientWidth / 2, y: clientHeight / 2 };
    pointRef.current = undefined;
    view.scrollLeft = keepInPlace(left, x, clientWidth, size.width * before, size.width * scale);
    view.scrollTop = keepInPlace(top, y, clientHeight, size.height * before, size.height * scale);
    shownRef.current = { scale, left: view.scrollLeft, top: view.scrollTop };
  }, [size, scale]);

  const zoom = useEffectEvent((event: WheelEvent) => {
    const view = viewRef.current;
    // Two fingers that move apart on a touchpad also come with the Ctrl key.
    if (!view || !size || !(event.ctrlKey || event.metaKey)) return;
    // The browser would zoom the page.
    event.preventDefault();
    const { left, top } = view.getBoundingClientRect();
    const zoomed = zoomByWheel(scale, event);
    if (zoomed === scale) return;
    pointRef.current = { x: event.clientX - left, y: event.clientY - top };
    setZoom(name, { scale: zoomed, fits: false });
  });

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const handleWheel = (event: WheelEvent) => zoom(event);
    // React adds one that cannot keep the browser from zooming.
    view.addEventListener("wheel", handleWheel, { passive: false });
    // For the keys that scroll.
    const stopFocus = passFocus(view, () => view.focus({ preventScroll: true }));
    return () => {
      view.removeEventListener("wheel", handleWheel);
      stopFocus();
    };
  }, []);

  return (
    <div
      ref={viewRef}
      className="image-view"
      role="document"
      aria-label={title}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the keys scroll it.
      tabIndex={0}
      onScroll={({ currentTarget: { scrollLeft: left, scrollTop: top } }) => {
        shownRef.current = { ...shownRef.current, left, top };
        updateViewState(name, { scroll: { left, top } });
      }}
    >
      <img
        ref={imageRef}
        data-overflows={overflows || undefined}
        data-dragged={isDragged || undefined}
        src={src}
        alt={title}
        draggable={false}
        style={size ? { width: size.width * scale, height: size.height * scale } : { visibility: "hidden" }}
        // An SVG can have no size of its own.
        onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
          setSize({ width: naturalWidth || 300, height: naturalHeight || 150 })
        }
        onError={onError}
      />
    </div>
  );
}
