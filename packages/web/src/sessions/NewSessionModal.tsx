import { Autocomplete, Button, Combobox, Group, Modal, Stack, Text } from "@mantine/core";
import type { Branch, BranchRejection } from "@manualpilot/develop-server/git";
import type { NewSession, Sessions } from "@manualpilot/develop-server/sessions";
import { getWorktreePath } from "@manualpilot/develop-server/worktree-path";
import { type SubmitEvent, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { DirectoryInput } from "../workspaces/DirectoryInput.tsx";
import { useWorkspaces } from "../workspaces/WorkspacesProvider.tsx";

interface NewSessionModalProps {
  opened: boolean;
  /** The ones that are there already. */
  sessions: Sessions;
  onClose: () => void;
  /** Returns what went wrong, if anything. */
  onAdd: (session: NewSession) => Promise<BranchRejection | undefined>;
}

/** The modal to add a session for a branch, which can be a new one. */
export function NewSessionModal({ opened, sessions, onClose, onAdd }: NewSessionModalProps) {
  return (
    <Modal
      title="New session"
      size="lg"
      opened={opened}
      onClose={onClose}
      closeButtonProps={{ "aria-label": "Close" }}
    >
      <NewSessionForm sessions={sessions} onAdd={onAdd} onAdded={onClose} />
    </Modal>
  );
}

interface NewSessionFormProps {
  sessions: Sessions;
  onAdd: NewSessionModalProps["onAdd"];
  onAdded: () => void;
}

/** The server checks what is filled in, and makes the branch if there is none with that name. */
function NewSessionForm({ sessions, onAdd, onAdded }: NewSessionFormProps) {
  const workspace = useWorkspaces().current.name;
  const [branches, setBranches] = useState<readonly Branch[]>([]);
  const [defaultParent, setDefaultParent] = useState<string>();
  const [typedBranch, setTypedBranch] = useState("");
  const [branchesOpened, setBranchesOpened] = useState(false);
  // Undefined for as long as the user leaves it at the default.
  const [pickedPath, setPickedPath] = useState<string>();
  const [pickingPath, setPickingPath] = useState(false);
  const [pathError, setPathError] = useState<string | null>(null);
  const [rejection, setRejection] = useState<BranchRejection>();
  const [saving, setSaving] = useState(false);
  const branchRef = useRef<HTMLInputElement>(null);
  const worktreeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .workspaces({ name: workspace })
      .branches.get()
      .then(({ data, error }) => {
        if (data) return setBranches(data);
        setRejection({
          error: error.status === 409 ? error.value.error : "The server did not send the branches",
        });
      });
    api.preferences.get().then(({ data }) => setDefaultParent(data?.["git.defaultWorktreePath"]));
  }, [workspace]);

  const branch = typedBranch.trim();
  const existingWorktree = branches.find(({ name }) => name === branch)?.worktree;
  const defaultPath = branch && defaultParent && getWorktreePath(defaultParent, workspace, branch);
  const newPath = pickedPath ?? defaultPath ?? "";
  const worktree = existingWorktree ?? newPath;

  useEffect(() => {
    if (existingWorktree || !newPath) return;
    let outdated = false;
    api.directories["worktree-error"].get({ query: { path: newPath } }).then(({ data }) => {
      if (!outdated) setPathError(data?.error ?? null);
    });
    return () => {
      outdated = true;
      setPathError(null);
    };
  }, [existingWorktree, newPath]);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    // Without a path the server uses the default, but one that the user has cleared is an error.
    const problem = await onAdd({ branch, worktree: worktree || pickedPath });
    if (!problem) return onAdded();
    setSaving(false);
    setRejection(problem);
    if (problem.field) (problem.field === "branch" ? branchRef : worktreeRef).current?.focus();
  };

  /** For when a field changes. What is wrong with the repository stays. */
  const clearErrors = () => setRejection((rejection) => (rejection?.field ? undefined : rejection));
  const errorOf = (field: BranchRejection["field"]) => rejection?.field === field && rejection?.error;
  const inputProps = { autoComplete: "off", autoCapitalize: "off", spellCheck: false };

  return (
    <form onSubmit={submit}>
      <Stack>
        <Autocomplete
          {...inputProps}
          ref={branchRef}
          data-autofocus
          label="Branch"
          // A branch can only be open in one session.
          data={branches.map(({ name, worktree }) => ({
            value: name,
            label: name,
            disabled: sessions.some((session) => session.worktree === worktree),
          }))}
          value={typedBranch}
          onChange={(name) => {
            setTypedBranch(name);
            clearErrors();
          }}
          error={errorOf("branch")}
          openOnFocus={false}
          dropdownOpened={branchesOpened}
          onDropdownOpen={() => setBranchesOpened(true)}
          onDropdownClose={() => setBranchesOpened(false)}
          // This also submits the form, and the list would cover what is wrong.
          onKeyDown={(event) => {
            if (event.key === "Enter") setBranchesOpened(false);
          }}
          rightSection={<Combobox.Chevron />}
          rightSectionPointerEvents="none"
          styles={{ option: { overflowWrap: "anywhere" } }}
        />
        <DirectoryInput
          {...inputProps}
          ref={worktreeRef}
          label="Worktree path"
          // The button is below.
          comboboxProps={{ position: "top" }}
          disabled={Boolean(existingWorktree)}
          value={worktree}
          onChange={(path) => {
            setPickedPath(path);
            setPickingPath(true);
            clearErrors();
          }}
          onBlur={() => setPickingPath(false)}
          // On the way to a path there are directories with files, so this waits until the user is done.
          error={errorOf("worktree") || (!pickingPath && pathError)}
        />
        {rejection && !rejection.field && (
          <Text size="sm" c="red" role="alert" style={{ overflowWrap: "anywhere" }}>
            {rejection.error}
          </Text>
        )}
        <Group justify="flex-end">
          <Button type="submit" loading={saving}>
            Add session
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
