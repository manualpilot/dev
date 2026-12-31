import { Loader } from "@mantine/core";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useUploads } from "./uploads.ts";
import "./UploadLoader.css";

/** Shows for as long as something is uploaded to the worktree of the session. */
export function UploadLoader() {
  const { name: session } = useCurrentSession();
  const { isUploading } = useUploads(session);
  return isUploading && <Loader className="upload-loader" size={14} role="status" aria-label="Uploading" />;
}
