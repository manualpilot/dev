import { TabAreasProvider } from "./layout/TabAreas.tsx";
import { ViewTabs } from "./layout/ViewTabs.tsx";
import { Workbench } from "./layout/Workbench.tsx";

export function App() {
  return (
    <TabAreasProvider>
      <Workbench>
        <ViewTabs area="main" label="Main section views" />
      </Workbench>
    </TabAreasProvider>
  );
}
