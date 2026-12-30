import { ActionIcon } from "@mantine/core";
import { IconEye } from "@tabler/icons-react";
import { TextView, type TextViewProps } from "./FileView.tsx";
import { LanguagePicker } from "./LanguagePicker.tsx";
import { MARKDOWN } from "./languages.ts";
import { PageWithBar } from "./PageWithBar.tsx";
import { setPreview, usePreview } from "./previews.ts";
import { ZoomControls } from "./ZoomControls.tsx";

interface TextPageProps extends Omit<TextViewProps, "preview"> {
  /** What the bar has for it: the path of a file, or the name of a buffer. */
  label: string;
  /** Whether the text is that of an SVG, which shows as an image at first. */
  isSvg?: boolean;
  onPickLanguage: (language: string) => void;
}

/** The editor with a file or a buffer, below a bar that tells which one it is and what type it has. */
export function TextPage({ label, isSvg = false, onPickLanguage, ...props }: TextPageProps) {
  const { name, language } = props;
  const kind = isSvg ? "svg" : language === MARKDOWN ? "markdown" : undefined;
  const isPreview = usePreview(name, isSvg) && kind !== undefined;
  const actions = (
    <>
      {isSvg && isPreview && <ZoomControls name={name} />}
      {kind && (
        <ActionIcon
          size={18}
          variant={isPreview ? "filled" : "subtle"}
          color={isPreview ? undefined : "gray"}
          aria-label="Preview"
          aria-pressed={isPreview}
          onClick={() => setPreview(name, !isPreview)}
        >
          <IconEye size={14} />
        </ActionIcon>
      )}
      <LanguagePicker language={language} onPick={onPickLanguage} />
    </>
  );
  return (
    <PageWithBar label={label} actions={actions}>
      <TextView {...props} preview={isPreview ? kind : undefined} />
    </PageWithBar>
  );
}
