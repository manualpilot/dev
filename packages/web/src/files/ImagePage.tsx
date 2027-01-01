import type { FileDocumentName } from "@manualpilot/mp-dev-server/documents";
import { useEffect, useState } from "react";
import { useSharedDocument } from "../useSharedDocument.ts";
import { ImageView } from "./ImageView.tsx";
import { readImage } from "./open-files.ts";
import { PageWithBar } from "./PageWithBar.tsx";
import { Failure, Loading } from "./placeholders.tsx";
import { ZoomControls } from "./ZoomControls.tsx";
import "./FileView.css";

interface ImagePageProps {
  name: FileDocumentName;
  title: string;
  /** The path that the bar has. */
  label: string;
  onClickLabel: () => void;
}

/** An image in the worktree, also after its file changes. */
export function ImagePage({ name, title, label, onClickLabel }: ImagePageProps) {
  const [image, setImage] = useState<{ uri: string | undefined }>();
  // There is no text in it, but the server tells when the file changes.
  const { id, version } = useSharedDocument(name)?.status ?? {};

  // biome-ignore lint/correctness/useExhaustiveDependencies: each version is another image.
  useEffect(() => {
    if (id === undefined) return;
    let isStale = false;
    readImage(name).then((uri) => {
      if (!isStale) setImage({ uri });
    });
    return () => {
      isStale = true;
    };
  }, [name, id, version]);

  return (
    <PageWithBar
      label={label}
      onClickLabel={onClickLabel}
      actions={image?.uri !== undefined && <ZoomControls name={name} />}
    >
      <div className="file-view" tabIndex={-1} data-autofocus>
        {!image ? (
          <Loading />
        ) : image.uri === undefined ? (
          <Failure>The server could not read this image</Failure>
        ) : (
          <ImageView name={name} src={image.uri} title={title} />
        )}
      </div>
    </PageWithBar>
  );
}
