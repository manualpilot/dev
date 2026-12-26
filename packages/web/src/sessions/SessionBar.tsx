import type { Session } from "@develop/server/sessions";
import { ActionIcon, Button, Indicator, Menu, TextInput } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { type KeyboardEvent, type Ref, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CloseSessionModal, type StoppedClose } from "./CloseSessionModal.tsx";
import { NewSessionModal } from "./NewSessionModal.tsx";
import type { useSessions } from "./useSessions.ts";
import "./SessionBar.css";

/**
 * A button for each session of the workspace, which switches to it, and one to add a session. A session has a count of
 * the windows that have it open, if any, and a context menu to rename or close it. The counts only show while there is
 * more than one window in the workspace.
 */
export function SessionBar(sessions: ReturnType<typeof useSessions>) {
  const { list, current, select, add, rename, close } = sessions;
  const [adding, setAdding] = useState(false);
  // What the modal is about stays the same while it fades out.
  const [stopped, setStopped] = useState<StoppedClose>();
  const [modalOpened, setModalOpened] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const showCounts = list.reduce((total, { connected }) => total + connected, 0) > 1;

  const handleClose = async (session: Session, force: boolean) => {
    const problem = await close(session.id, force);
    if (problem) setStopped({ session, problem });
    flushSync(() => setModalOpened(problem !== undefined));
    // What had the focus is gone, the button of the session or the modal, so that moves to the session that shows now.
    if (!problem && (modalOpened || document.activeElement === document.body)) {
      listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    }
  };

  return (
    <div className="session-bar">
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form. */}
      <div ref={listRef} className="session-bar-list" role="group" aria-label="Sessions">
        {list.map((session) => (
          <SessionButton
            key={session.id}
            session={session}
            active={session.id === current.id}
            showCount={showCounts}
            onSelect={() => select(session.id)}
            onRename={(name) => rename(session.id, name)}
            onClose={() => handleClose(session, false)}
          />
        ))}
      </div>
      <ActionIcon variant="subtle" color="gray" aria-label="New session" onClick={() => setAdding(true)}>
        <IconPlus size={16} />
      </ActionIcon>
      <NewSessionModal opened={adding} sessions={list} onClose={() => setAdding(false)} onAdd={add} />
      <CloseSessionModal
        opened={modalOpened}
        stopped={stopped}
        onCancel={() => setModalOpened(false)}
        // After a failure it is not known whether others have it open.
        onConfirm={() => stopped && handleClose(stopped.session, "others" in stopped.problem)}
      />
    </div>
  );
}

interface SessionButtonProps {
  session: Session;
  active: boolean;
  showCount: boolean;
  onSelect: () => void;
  /** Returns whether it worked. */
  onRename: (name: string) => Promise<boolean>;
  onClose: () => void;
}

function SessionButton({ session, active, showCount, onSelect, onRename, onClose }: SessionButtonProps) {
  const { name, connected } = session;
  const [renaming, setRenaming] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // With more sessions than fit, the active one may be out of sight.
  useEffect(() => {
    if (active) buttonRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  const closeInput = () => {
    // It can also close because of a click somewhere else, which is where the focus stays then.
    const focused = document.activeElement === inputRef.current;
    flushSync(() => setRenaming(false));
    if (focused) buttonRef.current?.focus();
  };

  if (renaming) return <NameInput ref={inputRef} name={name} onSave={onRename} onClose={closeInput} />;
  return (
    <Indicator
      classNames={{ indicator: "session-indicator" }}
      label={connected}
      showZero={false}
      disabled={!showCount}
      color="gray.5"
      autoContrast
      size={14}
      offset={4}
      zIndex={1}
    >
      <Menu
        shadow="md"
        position="bottom-start"
        offset={2}
        // Otherwise it stays open when another session is clicked with the right button.
        clickOutsideCapture
      >
        <Menu.ContextMenu>
          <Button
            ref={buttonRef}
            classNames={{ root: "session-button", label: "session-button-label" }}
            size="compact-sm"
            variant={active ? "filled" : "subtle"}
            color={active ? undefined : "gray"}
            aria-pressed={active}
            aria-description={`${connected} connected`}
            onClick={onSelect}
          >
            {name}
          </Button>
        </Menu.ContextMenu>
        <Menu.Dropdown aria-label={`Session ${name}`}>
          <Menu.Item onClick={() => setRenaming(true)}>Rename</Menu.Item>
          <Menu.Item onClick={onClose}>Close</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Indicator>
  );
}

interface NameInputProps {
  ref: Ref<HTMLInputElement>;
  name: string;
  /** Returns whether it worked. */
  onSave: (name: string) => Promise<boolean>;
  onClose: () => void;
}

/** Takes the place of a session's button. Enter and leaving the field save the name, and Escape does not. */
function NameInput({ ref, name, onSave, onClose }: NameInputProps) {
  const [value, setValue] = useState(name);
  const [step, setStep] = useState<"editing" | "saving" | "failed">("editing");

  const save = async () => {
    if (step === "saving") return;
    const newName = value.trim();
    if (!newName || newName === name) return onClose();
    setStep("saving");
    if (await onSave(newName)) onClose();
    else setStep("failed");
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    // These also pick or drop what an input method suggests.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") save();
    if (event.key === "Escape") onClose();
  };

  return (
    <TextInput
      ref={ref}
      classNames={{ input: "session-name-input" }}
      size="xs"
      aria-label="Session name"
      autoComplete="off"
      spellCheck={false}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      value={value}
      onChange={(event) => setValue(event.currentTarget.value)}
      readOnly={step === "saving"}
      error={step === "failed"}
      onKeyDown={handleKeyDown}
      onBlur={save}
    />
  );
}
