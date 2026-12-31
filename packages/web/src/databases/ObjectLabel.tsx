import { Loader, Text, Tooltip } from "@mantine/core";
import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import type { DatabaseObject } from "@manualpilot/mp-dev-server/databases";
import {
  type Icon,
  IconBolt,
  IconColumns3,
  IconDatabase,
  IconDatabaseOff,
  IconEye,
  IconKey,
  IconListSearch,
  IconSchema,
  IconTable,
} from "@tabler/icons-react";
import { NameInput } from "../NameInput.tsx";

/** The groups have none, as what is in them does. */
const ICONS: Record<Exclude<DatabaseObject["type"], "group">, Icon> = {
  schema: IconSchema,
  table: IconTable,
  view: IconEye,
  index: IconListSearch,
  trigger: IconBolt,
  column: IconColumns3,
};

/** The icon and the name of something in a database, with what else there is to know about it. */
export function ObjectLabel({ object: { type, name, detail, isKey } }: { object: DatabaseObject }) {
  const ObjectIcon = type === "group" ? undefined : isKey ? IconKey : ICONS[type];
  return (
    <>
      {ObjectIcon && <ObjectIcon className="data-source-icon" size={14} aria-hidden />}
      <Text span size="sm" truncate>
        {name}
      </Text>
      {detail !== undefined && (
        <Text span size="xs" c="dimmed" truncate className="data-source-detail">
          {detail}
        </Text>
      )}
    </>
  );
}

interface SourceLabelProps {
  source: DataSource;
  isLoading: boolean;
  /** Why what shows in it can be out of date. */
  problem?: string | undefined;
  /** Whether there is a field in place of its name. */
  renaming: boolean;
  /** Returns whether it worked. */
  onRename: (name: string) => Promise<boolean>;
  onStopRenaming: () => void;
}

/** The icon and the name of a data source. Where the database is shows while the pointer is on the name. */
export function SourceLabel(props: SourceLabelProps) {
  const { source, isLoading, problem, renaming, onRename, onStopRenaming } = props;
  return (
    <>
      {isLoading ? (
        <Loader className="data-source-loading" size={14} />
      ) : problem !== undefined ? (
        <Tooltip label={problem} position="top-start">
          <IconDatabaseOff className="data-source-icon" size={14} role="img" aria-label={problem} />
        </Tooltip>
      ) : (
        <IconDatabase className="data-source-icon" size={14} aria-hidden />
      )}
      {renaming ? (
        // What happens in the field is not for the tree, which has keys of its own and opens what is clicked.
        // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps events from the tree.
        <div
          className="data-source-name"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <NameInput
            label="Data source name"
            className="data-source-name-input"
            name={source.name}
            onSave={onRename}
            onClose={onStopRenaming}
          />
        </div>
      ) : (
        <Tooltip label={source.location} position="right" openDelay={500}>
          <Text span size="sm" truncate>
            {source.name}
          </Text>
        </Tooltip>
      )}
    </>
  );
}
