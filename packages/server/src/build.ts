/** Which build of the server this is. */
export interface Build {
  /** The tag of the release. Only a release has one. */
  version: string | null;
  /** The full hash. It is only missing if the server was not built from a Git repository. */
  commit: string | null;
}

/**
 * Finds out what is being built. This is for use as a macro, which runs when the server is built, as the executable is
 * not in the repository. The workflow for releases sets RELEASE_VERSION.
 */
export function readBuild(): Build {
  const { stdout } = Bun.spawnSync(["git", "rev-parse", "--verify", "HEAD"], {
    cwd: import.meta.dir,
    stderr: "ignore",
  });
  return { version: process.env.RELEASE_VERSION || null, commit: stdout.toString().trim() || null };
}
