import { dlopen } from "bun:ffi";
import { closeSync, openSync } from "node:fs";

/** The request that finds the user namespace that owns another namespace. From linux/nsfs.h. */
const NS_GET_USERNS = 0xb701;

/** The options with which nsenter enters a namespace, by the names that the system has for them. */
const OPTIONS = { net: "--net", mnt: "--mount" } as const;

/**
 * Finds what nsenter needs to be in one of the namespaces of a sandbox with all rights, by the id of a process in that. No
 * process in the sandbox has those, as they are in another user namespace. The files stay open until this is closed.
 */
export function openNamespace(processId: number, kind: keyof typeof OPTIONS) {
  const namespace = openSync(`/proc/${processId}/ns/${kind}`, "r");
  const open = [namespace];
  const close = () => {
    for (const file of open.splice(0)) closeSync(file);
  };
  try {
    const owner = findOwner(namespace);
    open.push(owner);
    const toPath = (file: number) => `/proc/${process.pid}/fd/${file}`;
    return { options: [`--user=${toPath(owner)}`, `${OPTIONS[kind]}=${toPath(namespace)}`], close };
  } catch (error) {
    close();
    throw error;
  }
}

function findOwner(namespace: number) {
  const { symbols, close } = dlopen("libc.so.6", {
    ioctl: { args: ["int", "u64", "int"], returns: "int" },
  });
  const owner = symbols.ioctl(namespace, NS_GET_USERNS, 0);
  close();
  if (owner < 0) throw new Error("the system does not tell who owns a namespace of the sandbox");
  return owner;
}
