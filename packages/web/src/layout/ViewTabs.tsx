import { ActionIcon, Tabs } from "@mantine/core";
import { useMergedRef } from "@mantine/hooks";
import { IconPlus } from "@tabler/icons-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toFilePath, toFileViewId } from "../files/file-views.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { CloseTabModal, type StoppedClose } from "./CloseTabModal.tsx";
import { focusTab, focusView } from "./focus.ts";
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
 * does that too, and closes several at once. The button after them opens a new one, and so does a double click on the
 * room next to it. Without any tabs, there is no view.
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
  // The modal asks about these one after the other.
  const [stopped, setStopped] = useState<readonly StoppedClose[]>([]);
  const [modalOpened, setModalOpened] = useState(false);
  // A tab can also be closed in another window, or by the shell that ends.
  const waiting = stopped.filter(({ id }) => open.some((tab) => tab.id === id));
  if (modalOpened && waiting.length === 0) setModalOpened(false);

  const { ref: dragRef } = useViewDrag(TAB_DRAG, listRef, (drop) => {
    flushSync(() => tabs.move(drop.id, drop.area, drop.index));
    // The tab was in view during the drag, but the place it went to may not be. In another area it is a
    // new element, without the focus that the old one had.
    showTab(drop.list, drop.id)?.querySelector<HTMLElement>('[role="tab"]')?.focus({ preventScroll: true });
  });
  const mergedListRef = useMergedRef(listRef, dragRef);

  // With more tabs than fit, the active one may be out of sight, also after it gets a longer name.
  // biome-ignore lint/correctness/useExhaustiveDependencies(active?.title): The tab has another width with it.
  useEffect(() => {
    if (activeId !== undefined) showTab(listRef.current, activeId);
  }, [activeId, active?.title]);

  const findArea = () => listRef.current?.closest("[data-view-area]");
  const hasFocus = (id: string) => findTab(listRef.current, id)?.contains(document.activeElement) ?? false;

  const add = () => {
    flushSync(() => tabs.add(area));
    // A new file gets its name first, and has no view yet.
    focusView(findArea());
  };

  /** Returns the id that the tab has from then on, or undefined if it cannot have this name. */
  const saveName = async (tab: TabView, name: string) => {
    if (!tab.isNew && toFilePath(tab.id) === undefined) {
      tabs.rename(tab.id, name);
      return tab.id;
    }
    const path = await saveFileName(session, tab, name);
    if (path === undefined) return;
    const isFocused = hasFocus(tab.id);
    flushSync(() => latestTabs.current.placeFile(tab.id, path));
    const newId = toFileViewId(path);
    if (isFocused && tab.isNew) focusView(findArea());
    else if (isFocused) focusTab(findArea(), newId);
    return newId;
  };

  const handleSaveName = async (tab: TabView, name: string) => {
    const saving = { id: tab.id, newId: saveName(tab, name) };
    savingRef.current = saving;
    const newId = await saving.newId;
    if (savingRef.current === saving) savingRef.current = null;
    return newId !== undefined;
  };

  const stopNaming = ({ id, isNew }: TabView) => {
    // It can also stop because of a click somewhere else, which is where the focus stays then.
    const isFocused = hasFocus(id);
    flushSync(() => {
      setRenamedId((renamed) => (renamed === id ? undefined : renamed));
      if (isNew) latestTabs.current.close(id);
    });
    if (isFocused) focusTab(findArea(), id);
  };

  /** Finds out whether a tab can close. Returns undefined if it has a name that cannot be saved. */
  const prepareClose = async (tab: TabView) => {
    // If its name is still in the field, that is saved first.
    findTab(listRef.current, tab.id)?.querySelector("input")?.blur();
    const saving = savingRef.current;
    const id = saving?.id === tab.id ? await saving.newId : tab.id;
    if (id === undefined) return;
    const isNew = tab.isNew && id === tab.id;
    return { id, problem: isNew ? undefined : await findCloseProblem(session, id) };
  };

  /** Closes the tabs that lose nothing, and then asks about the others. */
  const close = async (closing: readonly TabView[]) => {
    const prepared = (await Promise.all(closing.map(prepareClose))).filter((tab) => tab !== undefined);
    const ready = prepared.filter(({ problem }) => problem === undefined);
    flushSync(() => latestTabs.current.close(...ready.map(({ id }) => id)));
    // The button that was clicked can be gone, so the focus moves to a tab that is still there.
    if (ready.length > 0 && document.activeElement === document.body) focusTab(findArea());

    const nextStopped = prepared.flatMap(({ id, problem }) => {
      const title = latestTabs.current.open[area].find((tab) => tab.id === id)?.title;
      return problem === undefined || title === undefined ? [] : [{ id, title, problem }];
    });
    if (nextStopped.length === 0) return;
    setStopped(nextStopped);
    setModalOpened(true);
  };

  const confirmClose = () => {
    const [first, ...others] = waiting;
    if (!first) return;
    flushSync(() => tabs.close(first.id));
    // The modal had the focus, and keeps it if there is another tab to ask about.
    if (others.length === 0) focusTab(findArea());
  };

  return (
    <Tabs
      className="view-tabs"
      data-view-area={area}
      value={activeId ?? null}
      onChange={(id) => {
        if (id && id !== activeId) tabs.select(area, id);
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
              naming={tab.isNew || tab.id === renamedId}
              onStartNaming={() => setRenamedId(tab.id)}
              onSaveName={(name) => handleSaveName(tab, name)}
              onStopNaming={() => stopNaming(tab)}
              onClose={() => close([tab])}
              onCloseAll={() => close(open)}
              onCloseOthers={() => close(open.filter(({ id }) => id !== tab.id))}
              onReturnFocus={() => focusTab(findArea(), tab.id)}
            />
          ))}
        </Tabs.List>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the button in it does the same. */}
        <div
          className="view-tabs-rest"
          onDoubleClick={(event) => {
            if (event.target === event.currentTarget) add();
          }}
        >
          <ActionIcon variant="subtle" color="gray" aria-label="New tab" onClick={add}>
            <IconPlus size={16} />
          </ActionIcon>
          {action && <div className="view-tabs-action">{action}</div>}
        </div>
      </div>

      {/* The key keeps one view's scroll position from carrying over to the next. */}
      <div key={activeId} className="view-tabs-body">
        {active && (
          <Tabs.Panel value={active.id} h="100%">
            {active.content}
          </Tabs.Panel>
        )}
      </div>

      <CloseTabModal
        opened={modalOpened}
        // What it is about stays the same while it fades out.
        stopped={waiting[0] ?? stopped.at(-1)}
        onCancel={() => setModalOpened(false)}
        onConfirm={confirmClose}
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
