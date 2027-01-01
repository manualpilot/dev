import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isBufferId, toFilePath, toFileViewId } from "../files/file-views.ts";
import { findLanguage, PLAIN_TEXT } from "../files/languages.ts";
import { saveBuffer, saveFileLanguage } from "../files/open-files.ts";
import { toName } from "../files/paths.ts";
import { SaveBufferModal } from "../files/SaveBufferModal.tsx";
import { forgetViewStates } from "../files/view-states.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { CloseTabModal, type StoppedClose } from "./CloseTabModal.tsx";
import { focusView } from "./focus.ts";
import { findCloseProblem, saveFileName } from "./tab-actions.ts";
import { type OpenView, useTabAreas } from "./useTabAreas.ts";
import type { Area } from "./views.tsx";

/** What the user can do with the tabs in an area, whether they show as tabs or as icons. */
export interface TabActions {
  /**
   * The id of the tab that has a field for its name. What is around the field has this id in `data-view-name`, and the
   * tab itself has it in `data-view`.
   */
  renamedId: string | undefined;
  startNaming: (tab: OpenView) => void;
  /** Returns whether it worked. */
  saveName: (tab: OpenView, name: string) => Promise<boolean>;
  stopNaming: (tab: OpenView) => void;
  /** Closes the tabs that lose nothing, and then asks about the others. */
  close: (tabs: readonly OpenView[]) => void;
  /** Asks where to save a buffer. */
  save: (tab: OpenView) => void;
  /** What asks the user. This has to be somewhere on the page. */
  modals: ReactNode;
}

export function useTabActions(area: Area): TabActions {
  const tabs = useTabAreas();
  const open = tabs.open[area];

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

  /** Returns the id that the tab has from then on, or undefined if it cannot have this name. */
  const saveTabName = async (tab: OpenView, name: string) => {
    const oldPath = toFilePath(tab.id);
    if (oldPath === undefined) {
      tabs.rename(tab.id, name);
      return tab.id;
    }
    const path = await saveFileName(session, oldPath, name);
    if (path === undefined) return;
    const isFocused = hasFocus(tab.id);
    flushSync(() => latestTabs.current.placeFile(tab.id, path));
    forgetViewStates(`${session}/${oldPath}`);
    const newId = toFileViewId(path);
    if (isFocused) focusView(area, newId);
    return newId;
  };

  const saveName = async (tab: OpenView, name: string) => {
    const saving = { id: tab.id, newId: saveTabName(tab, name) };
    savingRef.current = saving;
    const newId = await saving.newId;
    if (savingRef.current === saving) savingRef.current = null;
    return newId !== undefined;
  };

  const stopNaming = ({ id }: OpenView) => {
    // It can also stop because of a click somewhere else, which is where the focus stays then.
    const isFocused = hasFocus(id);
    flushSync(() => setRenamedId((renamed) => (renamed === id ? undefined : renamed)));
    if (isFocused) focusView(area, id);
  };

  /** Finds out whether a tab can close. Returns undefined if it has a name that cannot be saved. */
  const prepareClose = async (tab: OpenView) => {
    // If its name is still in the field, that is saved first.
    document.querySelector<HTMLElement>(`[data-view-name="${CSS.escape(tab.id)}"] input`)?.blur();
    const saving = savingRef.current;
    const id = saving?.id === tab.id ? await saving.newId : tab.id;
    return id === undefined ? undefined : { id, problem: await findCloseProblem(session, id) };
  };

  const close = async (closing: readonly OpenView[]) => {
    const prepared = (await Promise.all(closing.map(prepareClose))).filter((tab) => tab !== undefined);
    const ready = prepared.filter(({ problem }) => problem === undefined);
    flushSync(() => latestTabs.current.close(...ready.map(({ id }) => id)));
    // What had the focus can be gone, the button that was clicked or the view.
    if (ready.length > 0 && document.activeElement === document.body) focusView(area);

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
    if (others.length === 0) focusView(area);
  };

  const startSaving = ({ id, title }: { id: string; title: string }, closes: boolean) => {
    setSaved({ id, title, closes });
    setModal("save");
  };
  const cancelSaving = () => {
    flushSync(() => setModal(undefined));
    // What had the focus before was in the other modal, which is gone.
    if (saved?.closes) focusView(area, saved.id);
  };
  /** Saves the buffer that the modal is about. Returns what went wrong, if anything. */
  const confirmSaving = async (path: string) => {
    if (!saved || !isBufferId(saved.id)) return;
    const { id, closes } = saved;
    const problem = await saveBuffer(`${session}:${id}`, `${session}/${path}`);
    if (problem !== undefined) return problem;
    const language = latestTabs.current.open[area].find((tab) => tab.id === id)?.language;
    // The name of the file goes first, if that tells what it is.
    if (language !== undefined && findLanguage(toName(path)) === PLAIN_TEXT) {
      await saveFileLanguage(`${session}/${path}`, language);
    }
    const others = closes ? waiting.filter((tab) => tab.id !== id) : [];
    flushSync(() => {
      if (closes) latestTabs.current.close(id);
      else latestTabs.current.placeFile(id, path);
      setModal(others.length > 0 ? "close" : undefined);
    });
    if (others.length === 0) focusView(area);
  };

  const modals = (
    <>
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
    </>
  );

  return {
    renamedId,
    startNaming: ({ id }) => setRenamedId(id),
    saveName,
    stopNaming,
    close,
    save: (tab) => startSaving(tab, false),
    modals,
  };
}

/** Whether the focus is on a tab, or in the field for its name. */
function hasFocus(id: string) {
  const name = CSS.escape(id);
  return !!document.activeElement?.closest(`[data-view="${name}"], [data-view-name="${name}"]`);
}
