import { ActionIcon, Text } from "@mantine/core";
import { IconEye } from "@tabler/icons-react";
import { TextView, type TextViewProps } from "./FileView.tsx";
import { LanguagePicker } from "./LanguagePicker.tsx";
import { MARKDOWN } from "./languages.ts";
import { setPreview, usePreview } from "./previews.ts";
import "./TextPage.css";

interface TextPageProps extends Omit<TextViewProps, "isPreview"> {
  /** What the bar has for it: the path of a file, or the name of a buffer. */
  label: string;
  onPickLanguage: (language: string) => void;
}

/** The editor with a file or a buffer, below a bar that tells which one it is and what type it has. */
export function TextPage({ label, onPickLanguage, ...props }: TextPageProps) {
  const { name, language } = props;
  const isMarkdown = language === MARKDOWN;
  const isPreview = usePreview(name) && isMarkdown;
  return (
    <div className="text-page">
      {/* Not in the text view, which would take the focus from a selection in it. */}
      <div className="text-page-bar">
        <Text size="xs" c="dimmed" truncate title={label}>
          {label}
        </Text>
        <div className="text-page-actions">
          {isMarkdown && (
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
        </div>
      </div>
      <TextView {...props} isPreview={isPreview} />
    </div>
  );
}
