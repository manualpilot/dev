import type { Monaco } from "../files/monaco.ts";
import { findFileByModel, findOpenModel } from "../files/open-files.ts";
import { registerNavigation } from "./navigation.ts";
import { registerProviders } from "./providers.ts";

/** Teaches the editor what the language servers know about the files that it has open. */
export function setUpLanguageServers(monaco: Monaco) {
  registerProviders(
    monaco,
    (model) => findFileByModel(model)?.toSource(),
    (session, file) => ("path" in file ? findOpenModel(`${session}/${file.path}`) : undefined),
  );
  registerNavigation(monaco, (model) => findFileByModel(model)?.toPlace());
}
