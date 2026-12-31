import { toName } from "../files/paths.ts";

/**
 * The type of what a browser downloads when it is dropped outside of it. Only Chrome and those that are made from it know
 * this, on Windows and macOS. For all others it means nothing.
 */
export const DOWNLOAD_TYPE = "DownloadURL";

/** What is dragged has this for the type, by its path as in FileNode, and where the server has the download. */
export function describeDownload(path: string, url: string) {
  const name = path.endsWith("/") ? `${toName(path)}.zip` : toName(path);
  // The parts are separated by colons. Only the last one can have more of them.
  return `application/octet-stream:${name.replaceAll(":", "_")}:${url}`;
}
