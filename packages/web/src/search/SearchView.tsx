import {
  ActionIcon,
  Button,
  Checkbox,
  CloseButton,
  Collapse,
  Group,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { useDebouncedCallback, useSessionStorage } from "@mantine/hooks";
import type { Search } from "@manualpilot/mp-dev-server/search";
import { toRegExp } from "@manualpilot/mp-dev-server/search-pattern";
import { IconChevronRight, IconLetterCase, IconPlus, IconRegex } from "@tabler/icons-react";
import { type SubmitEvent, useRef, useState } from "react";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { toExcludedGlob } from "./excluded.ts";
import { SearchToggle } from "./SearchToggle.tsx";
import { SEARCH_RESULTS_VIEW, startSearch, useSearchDraft } from "./searches.ts";
import "./SearchView.css";

const INPUT_PROPS = {
  size: "xs",
  autoComplete: "off",
  autoCapitalize: "off",
  spellCheck: false,
} as const;

/** In milliseconds. A search starts once nothing was typed for this long. */
const TYPING_DELAY = 2000;

/**
 * The form to search the files in the worktree of the session. The results have a tab. It searches again with every change
 * to an option, and a while after the last one to the text.
 */
export function SearchView() {
  const { name: session, doc } = useCurrentSession();
  const { open, showSearchResults } = useTabAreas();
  const { search, change } = useSearchDraft(session, doc);
  const { pattern, isRegex, isCaseSensitive, excluded, includesIgnored } = search;
  const [isInvalid, setInvalid] = useState(false);
  const patternRef = useRef<HTMLInputElement>(null);
  // As it was in this window, also when the panel has shown another view, or after a reload.
  const [isAdvanced, setAdvanced] = useSessionStorage({
    key: "mp-dev:advanced-search",
    defaultValue: false,
    getInitialValueInEffect: false,
  });

  /** Whether the results can show without taking the place of what the user is at, which can be this form. */
  const canShowResults = () => {
    const areas = Object.entries(open);
    const [area] = areas.find(([, views]) => views.some(({ id }) => id === SEARCH_RESULTS_VIEW)) ?? ["main"];
    return [patternRef.current, document.activeElement].every(
      (element) => element?.closest<HTMLElement>("[data-view-area]")?.dataset.viewArea !== area,
    );
  };
  /** Returns whether it is a search that can run. */
  const run = (wanted: Search, isAutomatic: boolean) => {
    runLater.cancel();
    const { pattern, isRegex, isCaseSensitive, excluded, includesIgnored } = wanted;
    if (!pattern) return false;
    try {
      toRegExp(wanted);
    } catch {
      setInvalid(true);
      return false;
    }
    doc.transact(() => {
      startSearch(doc, { pattern, isRegex, isCaseSensitive, excluded, includesIgnored });
      if (!isAutomatic || canShowResults()) showSearchResults();
    });
    return true;
  };
  const runLater = useDebouncedCallback(() => run(search, true), TYPING_DELAY);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!run(search, false)) patternRef.current?.focus();
  };
  const changeOption = (option: Partial<Search>) => {
    change(option);
    setInvalid(false);
    run({ ...search, ...option }, true);
  };

  return (
    <Stack gap="xs">
      <form onSubmit={submit}>
        <Stack gap="xs">
          <TextInput
            {...INPUT_PROPS}
            ref={patternRef}
            data-autofocus
            aria-label="Search"
            placeholder="Search"
            value={pattern}
            onChange={({ currentTarget }) => {
              change({ pattern: currentTarget.value });
              setInvalid(false);
              runLater();
            }}
            error={isInvalid && "Invalid regular expression"}
            rightSectionWidth={52}
            rightSection={
              <Group gap={2} wrap="nowrap">
                <SearchToggle
                  label="Match case"
                  icon={IconLetterCase}
                  isOn={isCaseSensitive}
                  onChange={(isCaseSensitive) => changeOption({ isCaseSensitive })}
                />
                <SearchToggle
                  label="Regular expression"
                  icon={IconRegex}
                  isOn={isRegex}
                  onChange={(isRegex) => changeOption({ isRegex })}
                />
              </Group>
            }
          />
          <Button type="submit" size="xs" disabled={!pattern}>
            Search
          </Button>
        </Stack>
      </form>
      <UnstyledButton
        className="search-advanced"
        aria-expanded={isAdvanced}
        onClick={() => setAdvanced(!isAdvanced)}
      >
        <IconChevronRight size={14} aria-hidden />
        Advanced
      </UnstyledButton>
      <Collapse expanded={isAdvanced} transitionDuration={0}>
        <Stack gap="xs">
          <Checkbox
            size="xs"
            label="Include ignored files"
            checked={includesIgnored}
            onChange={({ currentTarget }) => changeOption({ includesIgnored: currentTarget.checked })}
          />
          <ExcludedEditor excluded={excluded} onChange={(excluded) => changeOption({ excluded })} />
        </Stack>
      </Collapse>
    </Stack>
  );
}

interface ExcludedEditorProps {
  excluded: readonly string[];
  onChange: (excluded: string[]) => void;
}

/** The patterns of the paths to leave out, and a form to add one. What is typed there does not count until then. */
function ExcludedEditor({ excluded, onChange }: ExcludedEditorProps) {
  const [typed, setTyped] = useState("");
  const pattern = toExcludedGlob(typed);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    onChange([...new Set([...excluded, pattern])]);
    setTyped("");
  };
  return (
    <form onSubmit={submit}>
      <TextInput
        {...INPUT_PROPS}
        aria-label="Exclude pattern"
        placeholder="Exclude pattern"
        value={typed}
        onChange={({ currentTarget }) => setTyped(currentTarget.value)}
        rightSection={
          <ActionIcon
            type="submit"
            size={22}
            variant="subtle"
            color="gray"
            aria-label="Add pattern"
            disabled={!pattern}
          >
            <IconPlus size={16} />
          </ActionIcon>
        }
      />
      {excluded.length > 0 && (
        <ul className="search-excluded" aria-label="Excluded patterns">
          {excluded.map((pattern) => (
            <li key={pattern}>
              <Text size="xs" ff="monospace">
                {pattern}
              </Text>
              <CloseButton
                size="xs"
                aria-label={`Remove ${pattern}`}
                onClick={() => onChange(excluded.filter((other) => other !== pattern))}
              />
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
