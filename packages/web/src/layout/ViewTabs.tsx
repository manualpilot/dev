import { Tabs } from "@mantine/core";
import { useMergedRef } from "@mantine/hooks";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SaveBufferContext } from "../files/BufferView.tsx";
import { isBufferId, toFilePath, toFileViewId } from "../files/file-views.ts";
import { saveBuffer } from "../files/open-files.ts";
import { SaveBufferModal } from "../files/SaveBufferModal.tsx";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { CloseTabModal, type StoppedClose } from "./CloseTabModal.tsx";
import { focusView } from "./focus.ts";
import { NewTab } from "./NewTab.tsx";
import { findCloseProblem, saveFileName } from "./tab-actions.ts";
import { type TabView, useTabAreas } from "./useTabAreas.ts";
import { TAB_DRAG, useViewDrag } from "./useViewDrag.ts";
import { ViewTab } from "./ViewTab.tsx";
import type { TabArea } from "./views.tsx";
import "./ViewTabs.css";

interface ViewTabsProps {
  area: TabArea;
  /** Names the group of tabs. */
  label: string;
  /** Goes at the right end of the row of tabs. */
  action?: ReactNode;
}

/**
 * A row of tabs and the view they pick, filling the parent. Tabs can be dragged into another order or to
 * another area, renamed with a double click, and closed, also with the middle button of the mouse. Their context menu
 * does that too, and closes several at once. After them there is room for a new one. Without any tabs, there is no
 * view.
 */
export function ViewTabs({ area, label, action }: ViewTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabs = useTabAreas();
  const open = tabs.open[area];
  const active = tabs.active[area];
  const activeId = active?.id;

  // What waits for the server goes on with the tabs as they are by then.
  const latestTabs = useRef(tabs);
  useLayoutEffect(() => {
    latestTabs.current = tabs;
  });

  const session = useCurrentSession().name;
  const [renamedId, setRenamedId] = useState<string>();
  /** The last name that is being saved, with the id that the tab has after that, if it works. */
  const savingRef = useRef<{ id: string; newId: Promise<string | undefined> }>(null);
  /** The modal that is open: the one that asks whether to close a tab, or the one that asks where to save a buffer. */
  const [modal, setModal] = useState<"close" | "save">();
  // The first modal asks about these one after the other.
  const [stopped, setStopped] = useState<readonly StoppedClose[]>([]);
  /** What the second one is about, and whether its tab closes after that. */
  const [saved, setSaved] = useState<{ id: string; title: string; closes: boolean }>();
  // A tab can also be closed in another window, or by the shell that ends.
  const isOpen = (id: string) => open.some((tab) => tab.id === id);
  const waiting = stopped.filter(({ id }) => isOpen(id));
  if (modal === "close" && waiting.length === 0) setModal(undefined);
  if (modal === "save" && !(saved && isOpen(saved.id))) setModal(undefined);

  const { ref: dragRef } = useViewDrag(TAB_DRAG, listRef, (drop) => {
    flushSync(() => tabs.move(drop.id, drop.area, drop.index));
    // The tab was in view during the drag, but the place it went to may not be.
    showTab(drop.list, drop.id);
    focusView(drop.list.closest("[data-view-area]"));
  });
  const mergedListRef = useMergedRef(listRef, dragRef);

  // With more tabs than fit, the active one may be out of sight, also after it gets a longer name.
  // biome-ignore lint/correctness/useExhaustiveDependencies(active?.title): The tab has another width with it.
  useEffect(() => {
    if (activeId !== undefined) showTab(listRef.current, activeId);
  }, [activeId, active?.title]);

  const findArea = () => listRef.current?.closest("[data-view-area]");
  const hasFocus = (id: string) => findTab(listRef.current, id)?.contains(document.activeElement) ?? false;

  const addTerminal = () => {
    flushSync(() => tabs.addTerminal(area));
    focusView(findArea());
  };
  const addBuffer = () => {
    flushSync(() => tabs.addBuffer());
    focusView(findArea());
  };

  /** Returns the id that the tab has from then on, or undefined if it cannot have this name. */
  const saveName = async (tab: TabView, name: string) => {
    const oldPath = toFilePath(tab.id);
    if (oldPath === undefined) {
      tabs.rename(tab.id, name);
      return tab.id;
    }
    const path = await saveFileName(session, oldPath, name);
    if (path === undefined) return;
    const isFocused = hasFocus(tab.id);
    flushSync(() => latestTabs.current.placeFile(tab.id, path));
    const newId = toFileViewId(path);
    if (isFocused) focusView(findArea());
    return newId;
  };

  const handleSaveName = async (tab: TabView, name: string) => {
    const saving = { id: tab.id, newId: saveName(tab, name) };
    savingRef.current = saving;
    const newId = await saving.newId;
    if (savingRef.current === saving) savingRef.current = null;
    return newId !== undefined;
  };

  const stopNaming = ({ id }: TabView) => {
    // It can also stop because of a click somewhere else, which is where the focus stays then.
    const isFocused = hasFocus(id);
    flushSync(() => setRenamedId((renamed) => (renamed === id ? undefined : renamed)));
    if (isFocused) focusView(findArea());
  };

  /** Finds out whether a tab can close. Returns undefined if it has a name that cannot be saved. */
  const prepareClose = async (tab: TabView) => {
    // If its name is still in the field, that is saved first.
    findTab(listRef.current, tab.id)?.querySelector("input")?.blur();
    const saving = savingRef.current;
    const id = saving?.id === tab.id ? await saving.newId : tab.id;
    return id === undefined ? undefined : { id, problem: await findCloseProblem(session, id) };
  };

  /** Closes the tabs that lose nothing, and then asks about the others. */
  const close = async (closing: readonly TabView[]) => {
    const prepared = (await Promise.all(closing.map(prepareClose))).filter((tab) => tab !== undefined);
    const ready = prepared.filter(({ problem }) => problem === undefined);
    flushSync(() => latestTabs.current.close(...ready.map(({ id }) => id)));
    // What had the focus can be gone, the button that was clicked or the view.
    if (ready.length > 0 && document.activeElement === document.body) focusView(findArea());

    const nextStopped = prepared.flatMap(({ id, problem }) => {
      const title = latestTabs.current.open[area].find((tab) => tab.id === id)?.title;
      return problem === undefined || title === undefined ? [] : [{ id, title, problem }];
    });
    if (nextStopped.length === 0) return;
    setStopped(nextStopped);
    setModal("close");
  };

  const confirmClose = () => {
    const [first, ...others] = waiting;
    if (!first) return;
    flushSync(() => tabs.close(first.id));
    // The modal had the focus, and keeps it if there is another tab to ask about.
    if (others.length === 0) focusView(findArea());
  };

  const startSaving = ({ id, title }: { id: string; title: string }, closes: boolean) => {
    setSaved({ id, title, closes });
    setModal("save");
  };
  const cancelSaving = () => {
    flushSync(() => setModal(undefined));
    // What had the focus before was in the other modal, which is gone.
    if (saved?.closes) focusView(findArea());
  };
  /** Saves the buffer that the modal is about. Returns what went wrong, if anything. */
  const confirmSaving = async (path: string) => {
    if (!saved || !isBufferId(saved.id)) return;
    const { id, closes } = saved;
    const problem = await saveBuffer(`${session}:${id}`, `${session}/${path}`);
    if (problem !== undefined) return problem;
    const others = closes ? waiting.filter((tab) => tab.id !== id) : [];
    flushSync(() => {
      if (closes) latestTabs.current.close(id);
      else latestTabs.current.placeFile(id, path);
      setModal(others.length > 0 ? "close" : undefined);
    });
    if (others.length === 0) focusView(findArea());
  };

  return (
    <Tabs
      className="view-tabs"
      data-view-area={area}
      value={activeId ?? null}
      onChange={(id) => {
        // The view has to be there for the click, which comes after this.
        if (id && id !== activeId) flushSync(() => tabs.select(area, id));
      }}
    >
      <div className="view-tabs-header">
        <Tabs.List ref={mergedListRef} aria-label={label}>
          {open.map((tab) => (
            <ViewTab
              key={tab.id}
              tab={tab}
              active={tab.id === activeId}
              isOnly={open.length === 1}
              naming={tab.id === renamedId}
              onFocusView={() => focusView(findArea())}
              onStartNaming={() => setRenamedId(tab.id)}
              onSaveName={(name) => handleSaveName(tab, name)}
              onStopNaming={() => stopNaming(tab)}
              onClose={() => close([tab])}
              onCloseAll={() => close(open)}
              onCloseOthers={() => close(open.filter(({ id }) => id !== tab.id))}
            />
          ))}
        </Tabs.List>
        <NewTab onAddTerminal={addTerminal} onAddBuffer={area === "main" ? addBuffer : undefined}>
          {action && <div className="view-tabs-action">{action}</div>}
        </NewTab>
      </div>

      {/* The key keeps one view's scroll position from carrying over to the next. */}
      <div key={activeId} className="view-tabs-body">
        {active && (
          <Tabs.Panel value={active.id} h="100%">
            <SaveBufferContext value={() => startSaving(active, false)}>{active.content}</SaveBufferContext>
          </Tabs.Panel>
        )}
      </div>

      <CloseTabModal
        opened={modal === "close"}
        // What it is about stays the same while it fades out.
        stopped={waiting[0] ?? stopped.at(-1)}
        onCancel={() => setModal(undefined)}
        onConfirm={confirmClose}
        onSave={() => waiting[0] && startSaving(waiting[0], true)}
      />
      <SaveBufferModal
        opened={modal === "save"}
        name={saved?.title}
        onCancel={cancelSaving}
        onSave={confirmSaving}
      />
    </Tabs>
  );
}

function findTab(list: HTMLElement | null, id: string) {
  return list?.querySelector<HTMLElement>(`[data-view="${CSS.escape(id)}"]`);
}

/**
 * Scrolls the list to a tab, and returns it. Not scrollIntoView, which would also scroll the elements around
 * the list.
 */
function showTab(list: HTMLElement | null, id: string) {
  const tab = findTab(list, id);
  if (!list || !tab) return null;
  const [outer, inner] = [list.getBoundingClientRect(), tab.getBoundingClientRect()];
  if (inner.left < outer.left) list.scrollLeft += inner.left - outer.left;
  else if (inner.right > outer.right) list.scrollLeft += inner.right - outer.right;
  return tab;
}
