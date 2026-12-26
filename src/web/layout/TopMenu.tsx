import { Menu, Menubar } from "@mantine/core";

/** The menus in the top bar. Their items do nothing yet. */
export function TopMenu() {
  return (
    <Menubar aria-label="Application menu">
      <Menubar.Menu shadow="md">
        <Menubar.Target>File</Menubar.Target>
        <Menubar.Dropdown>
          <Menu.Item>New Workspace</Menu.Item>
          <Menu.Item>New File</Menu.Item>
          <Menu.Item>Preferences</Menu.Item>
        </Menubar.Dropdown>
      </Menubar.Menu>

      <Menubar.Menu shadow="md">
        <Menubar.Target>Help</Menubar.Target>
        <Menubar.Dropdown>
          <Menu.Item>About</Menu.Item>
          <Menu.Item>Licenses</Menu.Item>
        </Menubar.Dropdown>
      </Menubar.Menu>
    </Menubar>
  );
}
