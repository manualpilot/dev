import { NumberInput, Select, Switch } from "@mantine/core";
import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import { useState } from "react";
import { api } from "../api.ts";

export interface FieldProps {
  label: string;
  preferences: Preferences;
  onSaved: (preferences: Preferences) => void;
}

/** The preferences that have a value of this type. */
type KeyOf<Value> = {
  [Key in keyof Preferences]: Preferences[Key] extends Value ? Key : never;
}[keyof Preferences];

interface SelectFieldProps<Key extends keyof Preferences> extends FieldProps {
  preference: Key;
  options: { value: Preferences[Key]; label: string }[];
}

/** For a preference with a few values to choose from. */
export function SelectField<Key extends KeyOf<string>>({
  preference,
  options,
  label,
  preferences,
  onSaved,
}: SelectFieldProps<Key>) {
  const { save, error } = useSave(preference, onSaved);
  return (
    <Select
      label={label}
      data={options}
      allowDeselect={false}
      value={preferences[preference]}
      onChange={(value) => {
        if (value) save(value);
      }}
      error={error}
    />
  );
}

interface SwitchFieldProps extends FieldProps {
  preference: KeyOf<boolean>;
}

/** For a preference that is on or off. */
export function SwitchField({ preference, label, preferences, onSaved }: SwitchFieldProps) {
  const { save, error } = useSave(preference, onSaved);
  return (
    <Switch
      label={label}
      checked={preferences[preference]}
      onChange={({ currentTarget: { checked } }) => save(checked)}
      error={error}
    />
  );
}

interface NumberFieldProps extends FieldProps {
  preference: KeyOf<number>;
  min: number;
  max: number;
}

/** For a preference that is a whole number. It is saved with Enter, or once the focus is somewhere else. */
export function NumberField({ preference, min, max, label, preferences, onSaved }: NumberFieldProps) {
  const saved = preferences[preference];
  // While it is empty, this is "".
  const [value, setValue] = useState<number | string>(saved);
  const { save, error } = useSave(preference, onSaved);

  const commit = () => {
    const number = value === "" ? saved : Math.max(Number(value), min);
    setValue(number);
    if (number !== saved) save(number);
  };

  return (
    <NumberInput
      label={label}
      autoComplete="off"
      hideControls
      allowDecimal={false}
      allowNegative={false}
      min={min}
      max={max}
      // One that is too small can be the start of another, and is only corrected afterwards.
      clampBehavior="none"
      isAllowed={({ floatValue }) => floatValue === undefined || floatValue <= max}
      value={value}
      onChange={setValue}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
      error={error}
    />
  );
}

function useSave<Key extends keyof Preferences>(key: Key, onSaved: FieldProps["onSaved"]) {
  const [failed, setFailed] = useState(false);
  return {
    save: async (value: Preferences[Key]) => {
      const { data } = await put(key, value);
      if (data) onSaved(data);
      setFailed(!data);
    },
    error: failed && <span role="alert">The server could not save this</span>,
  };
}

function put<Key extends keyof Preferences>(key: Key, value: Preferences[Key]) {
  // The types of the API do not tell that the value goes with the key.
  const route = api.preferences[key] as {
    put: (body: { value: Preferences[Key] }) => Promise<{ data: Preferences | null }>;
  };
  return route.put({ value });
}
