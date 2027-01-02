import { Loader, Text, Tooltip } from "@mantine/core";
import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import type { DatabaseKind, DatabaseObject } from "@manualpilot/mp-dev-server/databases";
import {
  type Icon,
  IconBolt,
  IconColumns3,
  IconDatabaseOff,
  IconEye,
  IconFolder,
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
  prefix: IconFolder,
  key: IconKey,
};

/** The logos are among the icons for files. */
const LOGOS: Record<DatabaseKind, string> = {
  sqlite: "/api/icons/file_type_sqlite",
  postgres: "/api/icons/file_type_pgsql",
  mysql: "/api/icons/file_type_mysql",
  redis: "/api/icons/file_type_redis",
};
const MARIADB_LOGO = "/api/icons/file_type_mariadb";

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

/**
 * The name of a data source, with the logo of its kind of database. Where the database is shows while the pointer is on
 * the name.
 */
export function SourceLabel(props: SourceLabelProps) {
  const { source, isLoading, problem, renaming, onRename, onStopRenaming } = props;
  return (
    <>
      {isLoading ? (
        <Loader className="data-source-loading" size={16} />
      ) : problem !== undefined ? (
        <Tooltip label={problem} position="top-start">
          <IconDatabaseOff className="data-source-icon" size={16} role="img" aria-label={problem} />
        </Tooltip>
      ) : (
        <img
          className="data-source-icon"
          src={source.isMariaDb ? MARIADB_LOGO : LOGOS[source.kind]}
          alt=""
          width={16}
          height={16}
          draggable={false}
        />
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
