import { Button, Modal, NavLink, Text, TextInput, Title } from "@mantine/core";
import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import { IconSearch } from "@tabler/icons-react";
import { type UIEvent, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { CATEGORIES } from "./categories.tsx";
import { savePreference } from "./fields.tsx";
import { usePreferences } from "./PreferencesProvider.tsx";
import "./PreferencesModal.css";

interface PreferencesModalProps {
  opened: boolean;
  onClose: () => void;
}

/**
 * The modal with the preferences: the categories on the left, and on the right a list with the settings in all of them.
 * The title of the category that the list is at stays at the top. The search is for both.
 */
export function PreferencesModal({ opened, onClose }: PreferencesModalProps) {
  return (
    <Modal
      title="Preferences"
      size={1040}
      padding={0}
      radius="md"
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
  /** What they are before the user changes anything. */
  const [defaults, setDefaults] = useState<Preferences>();
  /** How many times each category went back to that, by name. Its fields start over then. */
  const [resets, setResets] = useState<Record<string, number>>({});
  /** The name of the one where that failed. */
  const [failedReset, setFailedReset] = useState<string>();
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
    api.preferences.defaults.get().then(({ data }) => setDefaults(data ?? undefined));
  }, [change]);

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const isSearching = words.length > 0;
  const categories = CATEGORIES.map(({ groups, ...category }) => {
    const found = groups.map(({ name, settings }) => {
      const shown = settings.map((setting) => {
        const text = `${category.name} ${name} ${setting.label}`.toLowerCase();
        const isUsed = typeof preferences !== "object" || (setting.isUsed?.(preferences) ?? true);
        return { ...setting, hidden: !isUsed || !words.every((word) => text.includes(word)) };
      });
      return { name, settings: shown, hidden: shown.every(({ hidden }) => hidden) };
    });
    return { ...category, groups: found, hidden: found.every(({ hidden }) => hidden) };
  });

  // There is none for the results of a search.
  const currentCategory =
    typeof preferences === "object" && defaults && !isSearching ? CATEGORIES[current] : undefined;
  const changed =
    currentCategory?.groups
      .flatMap(({ settings }) => settings.map(({ preference }) => preference))
      .filter((key) => typeof preferences === "object" && preferences[key] !== defaults?.[key]) ?? [];
  const reset = async () => {
    if (!currentCategory || !defaults) return;
    const { name } = currentCategory;
    setFailedReset(undefined);
    for (const key of changed) {
      const { data } = await savePreference(key, defaults[key]);
      if (!data) {
        setFailedReset(name);
        break;
      }
      change(data);
    }
    setResets((resets) => ({ ...resets, [name]: (resets[name] ?? 0) + 1 }));
  };

  const findSections = () => [...(listRef.current?.querySelectorAll("section") ?? [])];
  const handleSearch = (value: string) => {
    setSearch(value);
    setCurrent(0);
    listRef.current?.scrollTo({ top: 0 });
  };
  const jumpTo = (index: number) => listRef.current?.scrollTo({ top: findSections()[index]?.offsetTop });
  const handleScroll = ({ currentTarget: list }: UIEvent<HTMLElement>) => {
    if (isSearching) return;
    // The places of the sections are whole pixels, unlike how far the list has scrolled.
    const isPast = (section: HTMLElement) => section.offsetTop <= list.scrollTop + 1;
    setCurrent(Math.max(findSections().findLastIndex(isPast), 0));
  };

  return (
    <div className="preferences">
      <nav className="preferences-categories" aria-label="Categories">
        {categories.map(({ name, Icon, hidden }, index) => {
          // The results of a search can all show at once.
          const isCurrent = !isSearching && index === current;
          return (
            !hidden && (
              <NavLink
                key={name}
                component="button"
                label={name}
                leftSection={<Icon size={18} stroke={1.5} />}
                active={isCurrent}
                aria-current={isCurrent || undefined}
                onClick={() => jumpTo(index)}
              />
            )
          );
        })}
      </nav>
      <div
        ref={listRef}
        className="preferences-list"
        data-searching={isSearching || undefined}
        onScroll={handleScroll}
      >
        <div className="preferences-search">
          <TextInput
            aria-label="Search"
            placeholder="Search"
            leftSection={<IconSearch size={16} />}
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={({ currentTarget }) => handleSearch(currentTarget.value)}
            data-autofocus
          />
        </div>
        {preferences === "failed" ? (
          <Text className="preferences-failure" size="sm" c="red" role="alert">
            The server did not send the preferences
          </Text>
        ) : (
          preferences &&
          categories.map(({ name, groups, Preview, hidden }) => (
            // What is hidden stays there, as something in it may not be saved yet.
            <section key={name} aria-label={name} hidden={hidden}>
              <Title className="preferences-title" order={3} size="h4">
                {name}
              </Title>
              <div className="preferences-content">
                {Preview && (
                  <div className="preferences-card" aria-hidden>
                    <Text className="preferences-card-title" size="sm" fw={600}>
                      Live Preview
                    </Text>
                    <div className="preferences-card-preview">
                      <Preview />
                    </div>
                  </div>
                )}
                <div key={resets[name]} className="preferences-groups">
                  {groups.map(({ name, settings, hidden }) => (
                    <div key={name} className="preferences-card" hidden={hidden}>
                      <Title className="preferences-card-title" order={4} size="sm">
                        {name}
                      </Title>
                      {settings.map(({ label, render, hidden }) => (
                        <div key={label} className="preferences-setting" hidden={hidden}>
                          {render({ label, preferences, onSaved: change })}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ))
        )}
      </div>
      {currentCategory && (
        <footer className="preferences-footer">
          {failedReset === currentCategory.name && (
            <Text size="sm" c="red" role="alert">
              The server could not save this
            </Text>
          )}
          <Button variant="default" size="xs" disabled={changed.length === 0} onClick={reset}>
            Reset {currentCategory.name} to Default
          </Button>
        </footer>
      )}
    </div>
  );
}
