import { Autocomplete, type AutocompleteProps } from "@mantine/core";
import { type Ref, useEffect, useState } from "react";
import { api } from "../api.ts";

interface DirectoryInputProps extends AutocompleteProps {
  ref?: Ref<HTMLInputElement>;
  value: string;
}

/**
 * A field for a directory on the server, which suggests the ones that exist while its path is typed. Picking
 * one goes on with the directories in it.
 */
export function DirectoryInput({ value, onBlur, ...props }: DirectoryInputProps) {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    let outdated = false;
    api.directories.get({ query: { path: value } }).then(({ data }) => {
      if (!outdated) setSuggestions(data ?? []);
    });
    return () => {
      outdated = true;
    };
  }, [value]);

  return (
    <Autocomplete
      {...props}
      value={value}
      data={suggestions}
      // The server has done that. After a .. the suggestions do not even contain what was typed.
      filter={({ options }) => options}
      dropdownOpened={opened}
      onDropdownOpen={() => setOpened(true)}
      // Not onDropdownClose, which is also for when a suggestion is picked. With Enter that comes after
      // onKeyDown, so the dropdown is open again.
      onOptionSubmit={() => {
        setSuggestions([]);
        setOpened(true);
      }}
      onBlur={(event) => {
        setOpened(false);
        onBlur?.(event);
      }}
      // The error goes where the dropdown is, so that stays closed when the form is submitted with Enter, or
      // moves the focus here.
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === "Escape") setOpened(false);
      }}
      openOnFocus={false}
      styles={{ option: { overflowWrap: "anywhere" } }}
    />
  );
}
