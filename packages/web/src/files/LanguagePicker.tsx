import { Button, Combobox, useCombobox } from "@mantine/core";
import { IconChevronDown, IconSearch } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { nameLanguage, searchLanguages } from "./languages.ts";

/** The same as for the menus, see theme.ts. The type of the props does not have them, but they get to the popover. */
const CLICK_OUTSIDE = { clickOutsideEvents: ["pointerdown", "keydown"], clickOutsideCapture: true };

interface LanguagePickerProps {
  /** As the editor calls it. */
  language: string;
  onPick: (language: string) => void;
}

/** The button with the type of a file, which opens the list to pick another one from. */
export function LanguagePicker({ language, onPick }: LanguagePickerProps) {
  const [search, setSearch] = useState("");
  const combobox = useCombobox({
    onDropdownOpen: () => {
      setSearch("");
      combobox.focusSearchInput();
      // Once the list is there.
      window.setTimeout(() => combobox.selectActiveOption(), 0);
    },
    onDropdownClose: (source) => {
      combobox.resetSelectedOption();
      if (source === "keyboard") combobox.focusTarget();
    },
  });
  const { selectActiveOption, selectFirstOption } = combobox;
  const isSearching = search.trim() !== "";
  // For the Enter key.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each search has another list.
  useEffect(() => {
    if (isSearching) selectFirstOption();
    else selectActiveOption();
  }, [search, isSearching, selectActiveOption, selectFirstOption]);

  const name = nameLanguage(language);
  const found = searchLanguages(search);

  return (
    <Combobox
      store={combobox}
      position="bottom-end"
      width={240}
      shadow="md"
      {...CLICK_OUTSIDE}
      onOptionSubmit={(picked) => {
        onPick(picked);
        combobox.closeDropdown();
        // To go on with the text.
        combobox.targetRef.current
          ?.closest(".text-page")
          ?.querySelector<HTMLElement>("[data-autofocus]")
          ?.focus();
      }}
    >
      <Combobox.Target>
        <Button
          className="text-page-language"
          size="compact-xs"
          variant="subtle"
          aria-label={`File type: ${name}`}
          rightSection={<IconChevronDown size={12} />}
          onClick={() => combobox.toggleDropdown()}
        >
          {name}
        </Button>
      </Combobox.Target>
      <Combobox.Dropdown>
        <Combobox.Search
          aria-label="Search"
          leftSection={<IconSearch size={14} />}
          value={search}
          onChange={({ currentTarget: { value } }) => setSearch(value)}
        />
        <Combobox.Options className="text-page-languages" aria-label="File type">
          {found.map(({ id, name }) => (
            <Combobox.Option key={id} value={id} active={id === language}>
              {name}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
