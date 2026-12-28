import { Autocomplete, type AutocompleteProps } from "@mantine/core";
import { type Ref, useEffect, useState } from "react";
import { api } from "../api.ts";

interface DirectoryInputProps extends AutocompleteProps {
  ref?: Ref<HTMLInputElement>;
  value: string;
  /** The directory that the path starts from, as an absolute path. Without one, the path is a full one. */
  root?: string;
}

/**
 * A field for a directory on the server, which suggests the ones that exist while its path is typed. Picking
 * one goes on with the directories in it.
 */
export function DirectoryInput({ value, root, onBlur, ...props }: DirectoryInputProps) {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    let outdated = false;
    const start = root === undefined ? "" : `${root}/`;
    api.directories.get({ query: { path: start + value } }).then(({ data }) => {
      if (outdated) return;
      // With a .. they can be outside of the root.
      const inRoot = data?.filter((path) => path.startsWith(start)) ?? [];
      setSuggestions(inRoot.map((path) => path.slice(start.length)));
    });
    return () => {
      outdated = true;
    };
  }, [value, root]);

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
