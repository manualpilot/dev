/** Where the worktree of a branch goes, unless the user picks another path. The web app uses this too. */
export function getWorktreePath(parent: string, workspace: string, branch: string) {
  // With a / in it, the name of a branch would make directories in directories.
  return `${parent}/${workspace}-${branch.replaceAll("/", "-")}`;
}
