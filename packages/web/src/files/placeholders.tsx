import { Loader, Text } from "@mantine/core";
import "./FileView.css";

/** Takes the place of a file until it is there. */
export function Loading() {
  return (
    <div className="file-view-loading" role="status" aria-label="Loading file">
      <Loader />
    </div>
  );
}

/** Tells what went wrong with a file. */
export function Failure({ children }: { children: string }) {
  return (
    <Text size="sm" c="red" p={12} role="alert">
      {children}
    </Text>
  );
}
