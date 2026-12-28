import { TextInput } from "@mantine/core";
import { type KeyboardEvent, type Ref, useState } from "react";

interface NameInputProps {
  ref?: Ref<HTMLInputElement>;
  label: string;
  /** The class of the field itself. */
  className: string;
  name: string;
  /** Whether nothing has this name yet, so that it is also saved as it is. */
  isNew?: boolean;
  /** Whether what follows the last dot is an extension, which is not selected at first. */
  isFile?: boolean;
  /** Whether an empty name is saved too. Otherwise that keeps the name as it is. */
  isOptional?: boolean;
  /** Returns whether it worked. */
  onSave: (name: string) => Promise<boolean>;
  onClose: () => void;
}

/** Takes the place of something while it is renamed. Enter and leaving the field save the name, and Escape does not. */
export function NameInput(props: NameInputProps) {
  const { ref, label, className, name, isNew = false, isFile = false, isOptional = false } = props;
  const { onSave, onClose } = props;
  // The name can change in the meantime, which is not what the user typed.
  const [oldName] = useState(name);
  const [value, setValue] = useState(name);
  const [step, setStep] = useState<"editing" | "saving" | "failed">("editing");

  const save = async () => {
    if (step === "saving") return;
    const newName = value.trim() || (isOptional ? "" : oldName);
    if (newName === oldName && !isNew) return onClose();
    setStep("saving");
    if (await onSave(newName)) onClose();
    else setStep("failed");
  };

  const selectName = (input: HTMLInputElement) => {
    const dot = input.value.lastIndexOf(".");
    // In a name such as ".gitignore" there is nothing before it.
    input.setSelectionRange(0, isFile && dot > 0 ? dot : input.value.length);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    // These also pick or drop what an input method suggests.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      // Otherwise it also presses the button that gets the focus after this.
      event.preventDefault();
      save();
    }
    if (event.key === "Escape") onClose();
  };

  return (
    <TextInput
      ref={ref}
      classNames={{ input: className }}
      size="xs"
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      autoFocus
      onFocus={(event) => selectName(event.currentTarget)}
      value={value}
      onChange={(event) => setValue(event.currentTarget.value)}
      readOnly={step === "saving"}
      error={step === "failed"}
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        // It is still the active one when it is the whole window that loses the focus.
        if (event.currentTarget !== document.activeElement) save();
      }}
    />
  );
}
