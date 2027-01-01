import {
  ActionIcon,
  CheckIcon,
  Input,
  NumberInput,
  SegmentedControl,
  Select,
  Slider,
  Switch,
} from "@mantine/core";
import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { type ReactNode, useId, useState } from "react";
import { api } from "../api.ts";

export interface FieldProps {
  label: string;
  preferences: Preferences;
  onSaved: (preferences: Preferences) => void;
}

/** The preferences that have a value of this type. */
export type KeyOf<Value> = {
  [Key in keyof Preferences]: Preferences[Key] extends Value ? Key : never;
}[keyof Preferences];

/** The values that a preference can have. */
export type Options<Key extends keyof Preferences> = { value: Preferences[Key]; label: string }[];

/** Puts the label of a field on the left and the rest on the right, with the error below that. */
export const ROW = {
  root: "preferences-row",
  label: "preferences-label",
  wrapper: "preferences-input",
  error: "preferences-error",
};

interface OptionFieldProps<Key extends keyof Preferences> extends FieldProps {
  preference: Key;
  options: Options<Key>;
}

interface SelectFieldProps<Key extends keyof Preferences> extends OptionFieldProps<Key> {
  /** Shows what a value looks like, next to its name. */
  renderIcon?: (value: Preferences[Key]) => ReactNode;
}

/** For a preference with a few values to choose from. */
export function SelectField<Key extends KeyOf<string>>({
  preference,
  options,
  renderIcon,
  label,
  preferences,
  onSaved,
}: SelectFieldProps<Key>) {
  const { save, error } = useSave(preference, onSaved);
  return (
    <Select
      label={label}
      classNames={{ ...ROW, wrapper: `${ROW.wrapper} preferences-select` }}
      data={options}
      allowDeselect={false}
      value={preferences[preference]}
      onChange={(value) => {
        if (value) save(value);
      }}
      error={error}
      leftSection={renderIcon?.(preferences[preference])}
      renderOption={
        renderIcon &&
        (({ option: { value, label }, checked }) => (
          <>
            {renderIcon(value)}
            <span>{label}</span>
            {checked && <CheckIcon className="preferences-check" />}
          </>
        ))
      }
    />
  );
}

/** For one where the values are so few and short that all of them show. */
export function SegmentedField<Key extends KeyOf<string>>({
  preference,
  options,
  label,
  preferences,
  onSaved,
}: OptionFieldProps<Key>) {
  const { save, error } = useSave(preference, onSaved);
  const labelId = useId();
  return (
    <Input.Wrapper
      label={label}
      labelElement="div"
      labelProps={{ id: labelId }}
      classNames={ROW}
      error={error}
    >
      <SegmentedControl
        classNames={{
          root: "preferences-segments",
          label: "preferences-segment-label",
          indicator: "preferences-segment",
        }}
        withItemsBorders={false}
        aria-labelledby={labelId}
        data={options}
        value={preferences[preference]}
        onChange={save}
      />
    </Input.Wrapper>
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
      labelPosition="left"
      classNames={{ root: "preferences-row", body: "preferences-switch", label: "preferences-label" }}
      withThumbIndicator={false}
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
  withSlider?: boolean;
}

/**
 * For a preference that is a whole number. What is typed is saved with Enter, or once the focus is somewhere else, and
 * the slider once it is let go.
 */
export function NumberField({
  preference,
  min,
  max,
  withSlider,
  label,
  preferences,
  onSaved,
}: NumberFieldProps) {
  const saved = preferences[preference];
  // While it is empty, this is "".
  const [value, setValue] = useState<number | string>(saved);
  const { save, error } = useSave(preference, onSaved);
  const number = value === "" ? saved : Math.max(Number(value), min);

  const commit = () => {
    setValue(number);
    if (number !== saved) save(number);
  };
  const step = (change: number) => {
    setValue(number + change);
    save(number + change);
  };

  return (
    <NumberInput
      label={label}
      classNames={{ ...ROW, wrapper: `${ROW.wrapper} preferences-number`, input: "preferences-number-input" }}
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
      // The arrow keys do the same as the buttons.
      leftSectionPointerEvents="all"
      leftSection={
        <ActionIcon
          variant="subtle"
          size="sm"
          tabIndex={-1}
          aria-label={`Decrease ${label}`}
          disabled={number <= min}
          onClick={() => step(-1)}
        >
          <IconMinus size={14} />
        </ActionIcon>
      }
      rightSection={
        <ActionIcon
          variant="subtle"
          size="sm"
          tabIndex={-1}
          aria-label={`Increase ${label}`}
          disabled={number >= max}
          onClick={() => step(1)}
        >
          <IconPlus size={14} />
        </ActionIcon>
      }
      inputContainer={(input) =>
        withSlider ? (
          <div className="preferences-slider">
            {input}
            <Slider
              classNames={{ root: "preferences-track", thumb: "preferences-thumb" }}
              flex={1}
              size="xs"
              thumbSize={14}
              label={null}
              thumbLabel={label}
              min={min}
              max={max}
              value={number}
              onChange={setValue}
              onChangeEnd={save}
            />
          </div>
        ) : (
          input
        )
      }
    />
  );
}

function useSave<Key extends keyof Preferences>(key: Key, onSaved: FieldProps["onSaved"]) {
  const [failed, setFailed] = useState(false);
  return {
    save: async (value: Preferences[Key]) => {
      const { data } = await savePreference(key, value);
      if (data) onSaved(data);
      setFailed(!data);
    },
    error: failed && <span role="alert">The server could not save this</span>,
  };
}

export function savePreference<Key extends keyof Preferences>(key: Key, value: Preferences[Key]) {
  // The types of the API do not tell that the value goes with the key.
  const route = api.preferences[key] as {
    put: (body: { value: Preferences[Key] }) => Promise<{ data: Preferences | null }>;
  };
  return route.put({ value });
}
