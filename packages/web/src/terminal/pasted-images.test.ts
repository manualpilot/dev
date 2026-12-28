import { expect, test } from "bun:test";
import { findPastedImages } from "./pasted-images.ts";

const PNG = new File(["1"], "one.png", { type: "image/png" });
const JPEG = new File(["2"], "two.jpg", { type: "image/jpeg" });
const TEXT = new File(["3"], "three.txt", { type: "text/plain" });

function find(files: File[], text = "") {
  return findPastedImages({ files, getData: () => text });
}

test("only images count", () => {
  expect(find([])).toEqual([]);
  expect(find([], "text")).toEqual([]);
  expect(find([PNG])).toEqual([PNG]);
  expect(find([PNG, TEXT, JPEG])).toEqual([PNG, JPEG]);
});

test("text comes before a picture of it, unless it is the names of the files", () => {
  expect(find([PNG], "text")).toEqual([]);
  expect(find([PNG], "one.png\ntext")).toEqual([]);
  expect(find([PNG], "one.png")).toEqual([PNG]);
  expect(find([PNG, JPEG], "one.png\rtwo.jpg")).toEqual([PNG, JPEG]);
});
