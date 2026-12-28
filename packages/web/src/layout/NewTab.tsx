import { ActionIcon, Menu } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { type MouseEvent, type ReactNode, useRef, useState } from "react";

interface NewTabProps {
  onAddTerminal: () => void;
  /** Without this, there are only terminals, and no menu to pick from. */
  onAddBuffer?: () => void;
  /** What else goes there. */
  children: ReactNode;
}

/** Next to the button, in pixels. */
const MENU_OFFSET = 2;

/**
 * What comes after a row of tabs: the button that opens a new one, and the room next to it, where a double click does
 * the same. If there is something to pick from, the menu for that opens at the pointer then.
 */
export function NewTab({ onAddTerminal, onAddBuffer, children }: NewTabProps) {
  const [opened, setOpened] = useState(false);
  const [offset, setOffset] = useState({ mainAxis: MENU_OFFSET, crossAxis: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const handleDoubleClick = ({ target, currentTarget, clientX, clientY }: MouseEvent) => {
    if (target !== currentTarget || !buttonRef.current) return;
    if (!onAddBuffer) return onAddTerminal();
    const { left, bottom } = buttonRef.current.getBoundingClientRect();
    setOffset({ mainAxis: clientY - bottom, crossAxis: clientX - left });
    setOpened(true);
  };

  const button = (
    <ActionIcon
      ref={buttonRef}
      variant="subtle"
      color="gray"
      aria-label="New tab"
      onClick={onAddBuffer ? undefined : onAddTerminal}
    >
      <IconPlus size={16} />
    </ActionIcon>
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the button in it does the same.
    <div className="view-tabs-rest" onDoubleClick={handleDoubleClick}>
      {onAddBuffer ? (
        <Menu
          shadow="md"
          position="bottom-start"
          offset={offset}
          // Otherwise it stays next to the button.
          middlewares={{ shift: { limiter: undefined } }}
          opened={opened}
          onChange={(opened) => {
            // This is for the button. While it fades out, the menu stays where it is.
            if (opened) setOffset({ mainAxis: MENU_OFFSET, crossAxis: 0 });
            setOpened(opened);
          }}
          // Mantine does this after a while, which would take the focus from the new tab.
          returnFocus={false}
          onClose={() => {
            if (dropdownRef.current?.contains(document.activeElement)) buttonRef.current?.focus();
          }}
        >
          <Menu.Target>{button}</Menu.Target>
          <Menu.Dropdown ref={dropdownRef}>
            <Menu.Item onClick={onAddTerminal}>Terminal</Menu.Item>
            <Menu.Item onClick={onAddBuffer}>Buffer</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ) : (
        button
      )}
      {children}
    </div>
  );
}
