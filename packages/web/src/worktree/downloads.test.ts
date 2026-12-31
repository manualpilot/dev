import { expect, test } from "bun:test";
import { describeDownload } from "./downloads.ts";

test.each([
  ["src/a, b?.ts", "a, b?.ts"],
  ["src/web/", "web.zip"],
  ["src/v1.2/", "v1.2.zip"],
  ["12:30: a.ts", "12_30_ a.ts"],
])("%j is downloaded as %j when it is dropped outside of the browser", (path, name) => {
  const url = "http://localhost:3000/api/files/download?name=a%3Ab";
  expect(describeDownload(path, url)).toBe(`application/octet-stream:${name}:${url}`);
});
