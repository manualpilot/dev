import { ServerMark } from "../language-servers/ServerMark.tsx";
import { ServerNotice } from "../language-servers/ServerNotice.tsx";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useReveal } from "../worktree/reveal.ts";
import { ImagePage } from "./ImagePage.tsx";
import { isImage, isSvg } from "./images.ts";
import { findLanguage } from "./languages.ts";
import { saveFileLanguage } from "./open-files.ts";
import { toName } from "./paths.ts";
import { TextPage } from "./TextPage.tsx";

/**
 * The editor with a file in the worktree of the session, or the image that it is, below its path from there. A click on the
 * path shows the file in the worktree.
 */
export function FilePage({ path }: { path: string }) {
  const { name: session, languages } = useCurrentSession();
  const name = `${session}/${path}` as const;
  const title = toName(path);
  const reveal = useReveal();
  const labelProps = { label: path, onClickLabel: () => reveal(path) };
  // Another one starts over.
  if (isImage(path)) return <ImagePage key={name} name={name} title={title} {...labelProps} />;
  const ownLanguage = findLanguage(title);
  return (
    <TextPage
      name={name}
      title={title}
      {...labelProps}
      isSvg={isSvg(path)}
      mark={<ServerMark name={name} />}
      notice={<ServerNotice name={name} />}
      language={languages?.find((file) => file.path === path)?.language ?? ownLanguage}
      onPickLanguage={(picked) => saveFileLanguage(name, picked === ownLanguage ? null : picked)}
    />
  );
}
