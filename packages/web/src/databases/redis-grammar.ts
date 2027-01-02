import type { TextmateGrammar } from "modern-monaco/core";

/** The commands that are the start of the names of others. */
const CONTAINERS = [
  ...["ACL", "CLIENT", "CLUSTER", "COMMAND", "CONFIG", "FUNCTION", "LATENCY", "MEMORY", "MODULE", "OBJECT"],
  ...["PUBSUB", "SCRIPT", "SLOWLOG", "XGROUP", "XINFO"],
];

/** What the editor colors the queries for Redis with. Each line starts with a command, or is a comment. */
export const REDIS_GRAMMAR: TextmateGrammar = {
  name: "redis",
  scopeName: "source.redis",
  patterns: [
    { name: "comment.line.redis", match: "^\\s*#.*$" },
    {
      match: `^\\s*((?i:${CONTAINERS.join("|")})\\s+[A-Za-z][\\w-]*(?!\\S)|[A-Za-z][\\w.]*(?!\\S))`,
      captures: { 1: { name: "keyword.other.redis" } },
    },
    {
      name: "string.quoted.double.redis",
      begin: '"',
      end: '"',
      patterns: [{ name: "constant.character.escape.redis", match: "\\\\(?:x[0-9a-fA-F]{2}|.)" }],
    },
    {
      name: "string.quoted.single.redis",
      begin: "'",
      end: "'",
      patterns: [{ name: "constant.character.escape.redis", match: "\\\\'" }],
    },
    {
      name: "constant.numeric.redis",
      match: "(?<!\\S)[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?(?!\\S)",
    },
  ],
};
