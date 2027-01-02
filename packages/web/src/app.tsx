import { useWindowEvent } from "@mantine/hooks";
import { PopOut } from "./layout/PopOut.tsx";
import { POP_OUT } from "./layout/pop-out.ts";
import { ViewTabs } from "./layout/ViewTabs.tsx";
import { Workbench } from "./layout/Workbench.tsx";
import { PreferencesProvider } from "./preferences/PreferencesProvider.tsx";
import { WorkspacesProvider } from "./workspaces/WorkspacesProvider.tsx";

export function App() {
  // The browser's own menu never shows. Elements that have a menu open it before the event gets here.
  useWindowEvent("contextmenu", (event) => event.preventDefault());

  return (
    <PreferencesProvider>
      <WorkspacesProvider>
        {POP_OUT ? (
          <PopOut address={POP_OUT} />
        ) : (
          <Workbench>
            <ViewTabs area="main" label="Main section views" />
          </Workbench>
        )}
      </WorkspacesProvider>
    </PreferencesProvider>
  );
}
