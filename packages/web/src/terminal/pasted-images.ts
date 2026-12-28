/**
 * Finds the images in what the user pastes. There are none if it has text, as some apps add a picture of what was copied
 * to that. The name of a file that was copied does not count as text.
 */
export function findPastedImages(data: Pick<DataTransfer, "getData"> & { files: Iterable<File> }) {
  const files = [...data.files];
  const text = data.getData("text/plain");
  const isText =
    text !== "" && !text.split(/[\r\n]+/).every((line) => files.some(({ name }) => name === line));
  return isText ? [] : files.filter(({ type }) => type.startsWith("image/"));
}
