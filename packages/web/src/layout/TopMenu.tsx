import { Menu, Menubar } from "@mantine/core";
import { IconCheck } from "@tabler/icons-react";
import { useState } from "react";
import { AboutModal } from "../about/AboutModal.tsx";
import { DOCUMENTATION } from "../about/links.ts";
import { LicensesModal } from "../licenses/LicensesModal.tsx";
import { PreferencesModal } from "../preferences/PreferencesModal.tsx";
import { UpdatesModal } from "../updates/UpdatesModal.tsx";
import { useWorkspaces } from "../workspaces/WorkspacesProvider.tsx";

const RECENT_WORKSPACES = 10;

/** The menus in the top bar. */
export function TopMenu() {
  const workspaces = useWorkspaces();
  const recent = workspaces.list.slice(0, RECENT_WORKSPACES);
  const [preferencesOpened, setPreferencesOpened] = useState(false);
  const [updatesOpened, setUpdatesOpened] = useState(false);
  const [aboutOpened, setAboutOpened] = useState(false);
  const [licensesOpened, setLicensesOpened] = useState(false);

  return (
    <>
      <Menubar
        aria-label="Application menu"
        onOpenChange={(index) => {
          if (index !== null) workspaces.refresh();
        }}
      >
        <Menubar.Menu shadow="md">
          <Menubar.Target>File</Menubar.Target>
          <Menubar.Dropdown>
            <Menu.Sub>
              <Menu.Sub.Target>
                <Menu.Sub.Item>Workspaces</Menu.Sub.Item>
              </Menu.Sub.Target>
              <Menu.Sub.Dropdown>
                {recent.map(({ name, directory }) => {
                  const isCurrent = name === workspaces.current.name;
                  return (
                    // A link, so that the browser opens it in a new tab when it is clicked with Ctrl.
                    <Menu.Item
                      key={name}
                      component="a"
                      href={`/${name}`}
                      title={directory}
                      aria-current={isCurrent ? "page" : undefined}
                      rightSection={isCurrent && <IconCheck size={14} />}
                    >
                      {name}
                    </Menu.Item>
                  );
                })}
                {recent.length > 0 && <Menu.Divider />}
                <Menu.Item onClick={workspaces.manage}>Manage Workspaces</Menu.Item>
              </Menu.Sub.Dropdown>
            </Menu.Sub>
            <Menu.Item onClick={() => setPreferencesOpened(true)}>Preferences</Menu.Item>
          </Menubar.Dropdown>
        </Menubar.Menu>

        <Menubar.Menu shadow="md">
          <Menubar.Target>Help</Menubar.Target>
          <Menubar.Dropdown>
            <Menu.Item component="a" href={DOCUMENTATION} target="_blank" rel="noreferrer">
              Documentation
            </Menu.Item>
            <Menu.Item onClick={() => setUpdatesOpened(true)}>Check for Updates</Menu.Item>
            <Menu.Item onClick={() => setAboutOpened(true)}>About</Menu.Item>
            <Menu.Item onClick={() => setLicensesOpened(true)}>Licenses</Menu.Item>
          </Menubar.Dropdown>
        </Menubar.Menu>
      </Menubar>
      <PreferencesModal opened={preferencesOpened} onClose={() => setPreferencesOpened(false)} />
      <UpdatesModal opened={updatesOpened} onClose={() => setUpdatesOpened(false)} />
      <AboutModal opened={aboutOpened} onClose={() => setAboutOpened(false)} />
      <LicensesModal opened={licensesOpened} onClose={() => setLicensesOpened(false)} />
    </>
  );
}
