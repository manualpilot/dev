import type { TerminalEvent, TerminalName, TerminalRequest } from "@manualpilot/mp-dev-server/terminals";
import type { GhosttyTheme, PtyCallbacks, PtyTransport, Restty } from "restty";
import { api } from "../api.ts";
import { MONOSPACE_FONTS } from "../fonts.ts";
import type { MonospaceStyle } from "../preferences/PreferencesProvider.tsx";
import { type Cursor, CursorDefault, DRAWN_STYLES, type UnfocusedCursorStyle } from "./cursor.ts";
import { findFontSize } from "./font-size.ts";
import { createFonts } from "./fonts.ts";
import { findPastedImages } from "./pasted-images.ts";

const SERVER_URL = `${window.location.origin.replace(/^http/, "ws")}/api/terminals`;

/** In milliseconds. */
const RETRY_DELAY = 500;
const REPORT_DELAY = 50;

/** What a program prints to put something on the clipboard, or to get what is there. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: These start with one.
const CLIPBOARD = /\x1b\]52;[^\x07\x1b]*(\x07|\x1b\\)/g;

/** The keys that come before the C, or are held along with it. */
const MODIFIERS = ["Control", "Meta", "Shift"];

/**
 * Clears everything. The start is for a sequence that was cut in two. Restty keeps the modes for the mouse, the focus and
 * what is pasted itself, and does not see that the last part resets them too.
 */
const RESET = "\x07\x1b\\\x1b[?1000;1002;1003;1005;1006;1015;1016;1004;1049;2004;2026l\x1bc";

type ResttyModule = typeof import("restty");

let restty: Promise<ResttyModule> | undefined;

/** Loads what draws the terminals, the first time that it is needed. */
export function loadRestty() {
  restty ??= import("restty");
  return restty;
}

interface TerminalOptions {
  name: TerminalName;
  /** Names the field that takes the input. */
  label: string;
  theme: GhosttyTheme;
  font: MonospaceStyle;
  /** Undefined while it is not known yet. */
  cursor: Cursor | undefined;
  unfocusedCursorStyle: UnfocusedCursorStyle;
  /** Whether text goes on the clipboard as soon as it is selected, and not only with Ctrl+C or Cmd+C. */
  copyOnSelect: boolean;
  /** Called when the shell has ended. */
  onEnd: () => void;
  onError: (error: string) => void;
  /** Called when an image that the user pasted did not get to the server. */
  onPasteError: (error: string) => void;
}

/**
 * Shows a terminal of the server in an element, which passes the focus on to it. The terminal has the size that the
 * server gives it, as it is the same in all windows. It can be lower than the element, and also wider, which then scrolls
 * to where the cursor is.
 */
export class OpenTerminal {
  readonly #container: HTMLElement;
  readonly #options: TerminalOptions;
  readonly #root = document.createElement("div");
  readonly #restty: Restty;
  readonly #cursor: CursorDefault;
  readonly #observer = new ResizeObserver(() => {
    this.#layOut();
    this.#sendSize();
  });
  /** These are there once Restty can print. */
  #callbacks: PtyCallbacks | undefined;
  #socket: WebSocket | undefined;
  #retry: ReturnType<typeof setTimeout> | undefined;
  /** How much output it has printed since it connected, in bytes. */
  #printed = 0;
  #report: ReturnType<typeof setTimeout> | undefined;
  #decoder = new TextDecoder();
  #size: { cols: number; rows: number } | undefined;
  /** The size that the server knows this window has room for. */
  #sentSize = "";
  /** The size of a character, in pixels. */
  #cell = { width: 0, height: 0 };
  #cursorColumn = 0;
  /** What was there already, while the server still sends that. */
  #past: (ArrayBuffer | TerminalEvent)[] | undefined;
  /** False while it prints that. */
  #isLive = false;
  #isPrinting = false;
  /** Whether the user last pressed the mouse for a program, and no key since. What that copies now is a selection. */
  #isSelecting = false;
  /** Puts such a selection on the clipboard. */
  #copySelection: (() => void) | undefined;

  constructor({ Restty }: ResttyModule, container: HTMLElement, options: TerminalOptions) {
    const { family, size, weight } = options.font;
    this.#container = container;
    this.#options = { ...options };
    this.#cursor = new CursorDefault(options.cursor);
    this.#root.className = "terminal-screen";
    container.append(this.#root);
    this.#restty = new Restty({
      root: this.#root,
      surface: {
        createInitialPane: { focus: false },
        // The shell gets all keys, and the page has no other menus like this.
        shortcuts: false,
        searchUi: false,
        defaultContextMenu: false,
        paneStyles: { paneBackground: "transparent", splitBackground: "transparent" },
      },
      terminal: {
        fonts: createFonts(family, weight),
        fontSize: findFontSize(size, MONOSPACE_FONTS[family].characterWidth, window.devicePixelRatio),
        fontSizeMode: "em",
        ligatures: false,
        theme: options.theme,
        // This is from our patch. Restty always has an outline, and does not see all changes of the focus.
        getCursorStyleOverride: () =>
          this.#hasFocus() ? null : DRAWN_STYLES[this.#options.unfocusedCursorStyle],
        autoResize: false,
        showResizeOverlay: false,
      },
      services: {
        ptyTransport: this.#createTransport(),
        // These are from our patch.
        callbacks: {
          onClipboardWrite: (write) => this.#copy(write),
          onPaste: (data, paste) => {
            const images = findPastedImages(data);
            if (images.length > 0) this.#pasteImages(images, paste);
            return images.length > 0;
          },
          onCursorColumnChange: (column) => {
            this.#cursorColumn = column;
            this.#scrollToCursor();
          },
        },
      },
    });
    this.#root.addEventListener("pointerdown", (event) => this.#handlePress(event));
    this.#root.addEventListener("pointerup", (event) => this.#handleRelease(event));
    // Before Restty, which has the keys from the window.
    this.#root.addEventListener("keydown", (event) => this.#handleKey(event), { capture: true });
    // Also before Restty, which only scrolls up and down.
    this.#root.addEventListener("wheel", (event) => this.#handleWheel(event), {
      capture: true,
      passive: false,
    });
    this.setLabel(options.label);
    container.onfocus = () => this.#restty.focus();
    if (document.activeElement === container) this.#restty.focus();
    // Once it is ready, it connects with the transport.
    this.#restty.connectPty();
  }

  setLabel(label: string) {
    this.#root.querySelector("textarea")?.setAttribute("aria-label", label);
  }

  setTheme(theme: GhosttyTheme) {
    this.#options.theme = theme;
    this.#restty.applyTheme(theme);
  }

  setCursor(cursor: Cursor | undefined) {
    this.#write(this.#cursor.set(cursor));
  }

  setUnfocusedCursorStyle(style: UnfocusedCursorStyle) {
    this.#options.unfocusedCursorStyle = style;
  }

  setCopyOnSelect(copyOnSelect: boolean) {
    this.#options.copyOnSelect = copyOnSelect;
  }

  close() {
    clearTimeout(this.#retry);
    clearTimeout(this.#report);
    this.#observer.disconnect();
    if (this.#socket) this.#socket.onopen = this.#socket.onmessage = this.#socket.onclose = null;
    this.#socket?.close();
    this.#container.onfocus = null;
    this.#restty.destroy();
    this.#root.remove();
  }

  #hasFocus() {
    return document.hasFocus() && this.#root.contains(document.activeElement);
  }

  /** For when a program copies something. Many do so as soon as the user has selected it with the mouse. */
  #copy(write: () => void) {
    if (this.#isSelecting && !this.#options.copyOnSelect) this.#copySelection = write;
    else write();
  }

  /** A program only gets text, and may run on another computer than the browser. So it gets paths on the server. */
  async #pasteImages(images: File[], paste: (text: string) => void) {
    const answers = await Promise.all(
      images.map((image) => api.terminals.images.post({ image }, { query: { name: this.#options.name } })),
    );
    // It was closed in the meantime.
    if (!this.#callbacks) return;
    const paths = answers.flatMap(({ data }) => (data ? [data.path] : []));
    if (paths.length < images.length) this.#options.onPasteError("The server could not save this");
    else paste(paths.join(" "));
  }

  #handlePress({ shiftKey }: PointerEvent) {
    // With Shift, the terminal selects.
    this.#isSelecting = !shiftKey && this.#restty.getMouseStatus().active;
    this.#copySelection = undefined;
  }

  #handleRelease({ button }: PointerEvent) {
    if (this.#options.copyOnSelect && button === 0 && !this.#isSelecting)
      this.#restty.copySelectionToClipboard();
  }

  #handleKey(event: KeyboardEvent) {
    if (MODIFIERS.includes(event.key)) return;
    const copySelection = this.#copySelection;
    this.#isSelecting = false;
    this.#copySelection = undefined;
    if (!copySelection || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    if (event.key.toLowerCase() !== "c") return;
    // The program does not get this, as it could stop. That also is so when Restty copies.
    event.preventDefault();
    event.stopPropagation();
    copySelection();
  }

  #handleWheel(event: WheelEvent) {
    const { scrollWidth, clientWidth } = this.#container;
    if (scrollWidth <= clientWidth || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    event.stopPropagation();
    this.#container.scrollLeft += event.deltaX;
  }

  #createTransport(): PtyTransport {
    return {
      connect: ({ callbacks }) => {
        this.#callbacks = callbacks;
        // Restty calls resize now, so the size of a character is known after this.
        callbacks.onConnect?.();
        this.#observer.observe(this.#container);
        this.#connect();
      },
      disconnect: () => {
        this.#callbacks = undefined;
      },
      // Also while the server cannot be reached, as it would print what the user types otherwise.
      isConnected: () => this.#callbacks !== undefined,
      sendInput: (data) => {
        // What it sends while it prints is not from the user, but the answer to a program. If that asked before, it has
        // had one.
        if (!this.#isPrinting) {
          // No program gets to see the clipboard.
          if (!data.startsWith("\x1b]52;")) this.#send({ type: "input", data });
        } else if (this.#isLive) this.#send({ type: "reply", data });
        return true;
      },
      resize: (_cols, _rows, { cellW = 0, cellH = 0 } = {}) => {
        this.#cell = { width: cellW / window.devicePixelRatio, height: cellH / window.devicePixelRatio };
        return true;
      },
    };
  }

  /** That happens again each time that the server cannot be reached for a while. */
  #connect() {
    const socket = new WebSocket(`${SERVER_URL}?name=${this.#options.name}`);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      this.#past = undefined;
      this.#printed = 0;
      this.#sentSize = "";
      this.#sendSize();
    };
    socket.onmessage = ({ data }) => this.#receive(data instanceof ArrayBuffer ? data : JSON.parse(data));
    socket.onclose = () => {
      this.#retry = setTimeout(() => this.#connect(), RETRY_DELAY);
    };
    this.#socket = socket;
  }

  /**
   * Prints what was there already all at once, when it has everything. A program that is gone can have had the mouse in
   * the middle of that, and the shell would get what the user does with it in the meantime.
   */
  #receive(message: ArrayBuffer | TerminalEvent) {
    const type = message instanceof ArrayBuffer ? "output" : message.type;
    if (type === "start") this.#past = [];
    this.#past?.push(message);
    if (this.#past && type !== "live") return;
    const messages = this.#past ?? [message];
    this.#past = undefined;
    for (const message of messages) this.#handle(message);
  }

  #handle(event: ArrayBuffer | TerminalEvent) {
    if (event instanceof ArrayBuffer) {
      this.#print(this.#decoder.decode(event, { stream: true }));
      this.#printed += event.byteLength;
      this.#report ??= setTimeout(() => {
        this.#report = undefined;
        this.#send({ type: "printed", length: this.#printed });
      }, REPORT_DELAY);
    } else if (event.type === "start") {
      this.#isLive = false;
      this.#decoder = new TextDecoder();
      this.#print(RESET);
    } else if (event.type === "size") {
      this.#size = event;
      this.#layOut();
    } else if (event.type === "live") this.#isLive = true;
    else if (event.type === "end") this.#options.onEnd();
    else if (event.type === "error") this.#options.onError(event.error);
  }

  #send(request: TerminalRequest) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(request));
  }

  #print(output: string) {
    // There can be something else on the clipboard by now.
    this.#write(this.#cursor.addTo(this.#isLive ? output : output.replace(CLIPBOARD, "")));
  }

  #write(output: string) {
    this.#isPrinting = true;
    this.#callbacks?.onData?.(output);
    this.#isPrinting = false;
  }

  #layOut() {
    if (!this.#size) return;
    const { cols, rows } = this.#size;
    // This also finds the size of a character again, which is another one after the page was zoomed.
    this.#restty.resize(cols, rows);
    this.#root.style.width = `${cols * this.#cell.width}px`;
    this.#root.style.height = `${rows * this.#cell.height}px`;
    this.#root.classList.add("has-size");
    this.#scrollToCursor();
  }

  /** Does nothing if it shows already. Otherwise, it goes to the start of the lines, unless that is too far away. */
  #scrollToCursor() {
    const { scrollLeft, clientWidth } = this.#container;
    const start = this.#cursorColumn * this.#cell.width;
    const end = start + this.#cell.width;
    if (start >= scrollLeft && end <= scrollLeft + clientWidth) return;
    this.#container.scrollLeft = end <= clientWidth ? 0 : end - clientWidth / 2;
  }

  /** Tells the server how much room there is. While the panel is closed, there is none, and it stays as it was. */
  #sendSize() {
    const cols = Math.floor(this.#container.clientWidth / this.#cell.width);
    const rows = Math.floor(this.#container.clientHeight / this.#cell.height);
    const size = `${cols}x${rows}`;
    if (cols < 1 || rows < 1 || size === this.#sentSize) return;
    this.#sentSize = size;
    this.#send({ type: "size", cols, rows });
  }
}
