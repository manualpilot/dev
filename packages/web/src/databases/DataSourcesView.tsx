import { type RenderTreeNodePayload, Text, Tree, useTree } from "@mantine/core";
import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import { IconChevronRight } from "@tabler/icons-react";
import { type KeyboardEvent, type MouseEvent, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { focusView } from "../layout/focus.ts";
import { useLatestTabAreas, useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useSharedMap } from "../useSharedDocument.ts";
import { DataSourceMenu } from "./DataSourceMenu.tsx";
import { removeDataSource, renameDataSource } from "./data-source-actions.ts";
import { ObjectLabel, SourceLabel } from "./ObjectLabel.tsx";
import {
  canOpen,
  isTable,
  listOpenAtFirst,
  type ObjectNode,
  toSourceNode,
  toSourceValue,
} from "./object-nodes.ts";
import { showRows } from "./queries.ts";
import { toDataSourceId } from "./query-views.ts";
import { RemoveDataSourceModal } from "./RemoveDataSourceModal.tsx";
import { loadSchema, useSchemas } from "./schemas.ts";
import "./DataSourcesView.css";

const NONE: readonly DataSource[] = [];

const isChevron = ({ target }: MouseEvent) =>
  target instanceof Element && target.closest(".data-source-chevron") !== null;

/**
 * The databases that the session can query, each with what is in it. A click on one shows its query, and the one with a
 * query that shows is the selected one here. A double click on a table shows its rows there. If there are more queries
 * for a database, it is the one that was used last. What is open is in the document of the session, so it is the same in
 * every browser.
 */
export function DataSourcesView() {
  const { name: session, doc, dataSources = NONE } = useCurrentSession();
  const { shown, openQuery, addQuery } = useTabAreas();
  const latestTabs = useLatestTabAreas();
  // Those that nobody has opened or closed yet are not in it.
  const openMap = doc.getMap<boolean>("open-database-objects");
  const changed = useSharedMap(openMap);
  const open = useMemo(
    () => ({ ...Object.fromEntries(listOpenAtFirst(dataSources).map((value) => [value, true])), ...changed }),
    [dataSources, changed],
  );
  const openSources = useMemo(
    () => dataSources.filter(({ id }) => open[toSourceValue(id)]),
    [dataSources, open],
  );
  const schemas = useSchemas(session, openSources);
  const data = useMemo(
    () => dataSources.map((source) => toSourceNode(source, schemas.get(`${session}:${source.id}`))),
    [session, dataSources, schemas],
  );
  const shownId = shown.map(toDataSourceId).find((id) => id !== undefined);
  const tree = useTree({
    expandedState: open,
    // The tree also calls this for what has nothing in it.
    onNodeExpand: (value) => {
      if (canOpen(value)) openMap.set(value, true);
      // Something else can have changed what is in it.
      const source = dataSources.find(({ id }) => toSourceValue(id) === value);
      if (source) loadSchema(session, source);
    },
    onNodeCollapse: (value) => openMap.set(value, false),
    selectedState: shownId === undefined ? [] : [toSourceValue(shownId)],
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const [renamedId, setRenamedId] = useState<number>();
  // What it is about stays the same while it fades out.
  const [removed, setRemoved] = useState<DataSource>();
  const [removeOpened, setRemoveOpened] = useState(false);

  const focusSource = (id: number) => {
    const selector = `[role="treeitem"][data-value="${toSourceValue(id)}"]`;
    containerRef.current?.querySelector<HTMLElement>(selector)?.focus();
  };
  const stopRenaming = (id: number) => {
    // It can also stop because of a click somewhere else, which is where the focus stays then.
    const isFocused = document.activeElement?.closest(".data-source-name") != null;
    flushSync(() => setRenamedId((before) => (before === id ? undefined : before)));
    if (isFocused) focusSource(id);
  };
  const remove = async () => {
    if (!removed || !(await removeDataSource(removed.id))) return false;
    const value = toSourceValue(removed.id);
    doc.transact(() => {
      latestTabs.current.closeQueries(removed.id);
      for (const key of [...openMap.keys()]) {
        if (key === value || key.startsWith(`${value}/`)) openMap.delete(key);
      }
    });
    setRemoveOpened(false);
    return true;
  };

  const handleKeyDown = ({ key, target }: KeyboardEvent) => {
    if (key === "Enter" && target instanceof HTMLElement) {
      target.querySelector<HTMLElement>(".data-source-label")?.click();
    }
  };

  const renderNode = ({ node, expanded, hasChildren, elementProps }: RenderTreeNodePayload) => {
    const content: ObjectNode = node.nodeProps?.content;
    const chevron = (
      <span className="data-source-chevron" data-open={expanded || undefined}>
        {hasChildren && <IconChevronRight size={14} aria-hidden />}
      </span>
    );
    if ("error" in content) {
      return (
        <div {...elementProps}>
          {chevron}
          <Text span size="sm" c="red" role="alert" className="data-source-error">
            {content.error}
          </Text>
        </div>
      );
    }

    const { source } = content;
    const handleClick = (event: MouseEvent) => {
      elementProps.onClick(event);
      if (isChevron(event) || "object" in content) return tree.toggleExpanded(node.value);
      if (!expanded) tree.expand(node.value);
      // It can be there by now.
      else if (schemas.get(`${session}:${source.id}`)?.error) loadSchema(session, source);
      openQuery(source.id);
    };
    // Both of its clicks come first, after which what is open is the same as before.
    const handleDoubleClick = (event: MouseEvent) => {
      if (isChevron(event) || !("object" in content) || !isTable(content.object)) return;
      const { id } = openQuery(source.id);
      showRows(`${session}:${id}`, source.kind, { schema: content.schema, name: content.object.name });
    };
    const rowProps = { ...elementProps, onClick: handleClick, onDoubleClick: handleDoubleClick };

    if ("object" in content) {
      return (
        <div {...rowProps}>
          {chevron}
          <ObjectLabel object={content.object} />
        </div>
      );
    }
    const { id, name } = source;
    return (
      <DataSourceMenu
        name={name}
        disabled={id === renamedId}
        onNewQuery={() => {
          flushSync(() => addQuery(id));
          focusView("main");
        }}
        onRefresh={() => {
          openMap.set(node.value, true);
          loadSchema(session, source);
        }}
        onRename={() => setRenamedId(id)}
        onRemove={() => {
          setRemoved(source);
          setRemoveOpened(true);
        }}
        onReturnFocus={() => focusSource(id)}
      >
        <div {...rowProps}>
          {chevron}
          <SourceLabel
            source={source}
            isLoading={expanded && content.isLoading}
            problem={content.problem}
            renaming={id === renamedId}
            onRename={(name) => renameDataSource(id, name)}
            onStopRenaming={() => stopRenaming(id)}
          />
        </div>
      </DataSourceMenu>
    );
  };

  return (
    <div ref={containerRef}>
      <Tree
        aria-label="Data sources"
        classNames={{ label: "data-source-label" }}
        levelOffset={14}
        data={data}
        tree={tree}
        renderNode={renderNode}
        expandOnClick={false}
        onKeyDown={handleKeyDown}
      />
      <RemoveDataSourceModal
        opened={removeOpened}
        name={removed?.name ?? ""}
        onCancel={() => setRemoveOpened(false)}
        onConfirm={remove}
      />
    </div>
  );
}
