import { Modal, NavLink, Stack, Text, TextInput, Title } from "@mantine/core";
import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import { IconSearch } from "@tabler/icons-react";
import { type UIEvent, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { CATEGORIES } from "./categories.tsx";
import { usePreferences } from "./PreferencesProvider.tsx";
import "./PreferencesModal.css";

interface PreferencesModalProps {
  opened: boolean;
  onClose: () => void;
}

/**
 * The modal with the preferences: the categories on the left, and on the right a list with the settings in all of them.
 * The search is for both.
 */
export function PreferencesModal({ opened, onClose }: PreferencesModalProps) {
  return (
    <Modal
      title="Preferences"
      size={760}
      padding={0}
      classNames={{ header: "preferences-header" }}
      opened={opened}
      onClose={onClose}
      closeButtonProps={{ "aria-label": "Close" }}
    >
      <Content />
    </Modal>
  );
}

function Content() {
  const [preferences, setPreferences] = useState<Preferences | "failed">();
  const [search, setSearch] = useState("");
  /** The place of the category that the list is at. */
  const [current, setCurrent] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const { update } = usePreferences();

  const change = useCallback(
    (preferences: Preferences) => {
      setPreferences(preferences);
      update(preferences);
    },
    [update],
  );

  useEffect(() => {
    api.preferences.get().then(({ data }) => (data ? change(data) : setPreferences("failed")));
  }, [change]);

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const isSearching = words.length > 0;
  const categories = CATEGORIES.map(({ name, settings }) => {
    const found = settings.map((setting) => {
      const text = `${name} ${setting.label}`.toLowerCase();
      const isUsed = typeof preferences !== "object" || (setting.isUsed?.(preferences) ?? true);
      return { ...setting, hidden: !isUsed || !words.every((word) => text.includes(word)) };
    });
    return { name, settings: found, hidden: found.every(({ hidden }) => hidden) };
  });

  const handleSearch = (value: string) => {
    setSearch(value);
    setCurrent(0);
    listRef.current?.scrollTo({ top: 0 });
  };
  const jumpTo = (index: number) => {
    const section = listRef.current?.children[index];
    if (section instanceof HTMLElement) listRef.current?.scrollTo({ top: section.offsetTop });
  };
  const handleScroll = ({ currentTarget: list }: UIEvent<HTMLElement>) => {
    if (isSearching) return;
    // The places of the sections are whole pixels, unlike how far the list has scrolled.
    const isPast = (section: Element) => (section as HTMLElement).offsetTop <= list.scrollTop + 1;
    setCurrent(Math.max([...list.children].findLastIndex(isPast), 0));
  };

  return (
    <div className="preferences">
      <TextInput
        className="preferences-search"
        aria-label="Search"
        placeholder="Search"
        leftSection={<IconSearch size={16} />}
        autoComplete="off"
        spellCheck={false}
        value={search}
        onChange={({ currentTarget }) => handleSearch(currentTarget.value)}
        data-autofocus
      />
      <nav className="preferences-categories" aria-label="Categories">
        {categories.map(({ name, hidden }, index) => {
          // The results of a search can all show at once.
          const isCurrent = !isSearching && index === current;
          return (
            !hidden && (
              <NavLink
                key={name}
                component="button"
                label={name}
                active={isCurrent}
                aria-current={isCurrent || undefined}
                onClick={() => jumpTo(index)}
              />
            )
          );
        })}
      </nav>
      {preferences === "failed" ? (
        <Text size="sm" c="red" p="md" role="alert">
          The server did not send the preferences
        </Text>
      ) : (
        <div
          ref={listRef}
          className="preferences-list"
          data-searching={isSearching || undefined}
          onScroll={handleScroll}
        >
          {preferences &&
            categories.map(({ name, settings, hidden }) => (
              // What is hidden stays there, as something in it may not be saved yet.
              <section key={name} aria-label={name} hidden={hidden}>
                <Stack>
                  <Title order={3} size="h4">
                    {name}
                  </Title>
                  {settings.map(({ label, render, hidden }) => (
                    <div key={label} hidden={hidden}>
                      {render({ label, preferences, onSaved: change })}
                    </div>
                  ))}
                </Stack>
              </section>
            ))}
        </div>
      )}
    </div>
  );
}
