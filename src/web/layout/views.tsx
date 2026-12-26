import { Box, Center, Text } from "@mantine/core";
import { type Icon, IconCircle, IconSquare, IconTriangle } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { HomePage } from "../pages/HomePage.tsx";

/** Something the main section or a panel can show. */
export interface View {
  id: string;
  title: string;
  content: ReactNode;
}

/** A view that is picked by an icon in a bar rather than by a tab. */
export interface IconView extends View {
  icon: Icon;
}

/** The views that an area with tabs opens. */
export interface TabViews {
  /** The ones that have a tab at first. */
  initialIds: readonly [string, ...string[]];
  find: (id: string) => View | undefined;
  /** Picks the view for a new tab, which is one that has no tab yet in any area. */
  nextId: (openIds: readonly string[]) => string;
}

// TODO: replace the placeholders below with the real views and icons.

/**
 * The views that each area with tabs opens. A tab can move to the other area, so all of them have to fit in
 * both, and no two have the same id.
 */
export const TAB_VIEWS = {
  main: numberedViews("main", (number) => ({
    title: `Main view ${number}`,
    content: number === 1 ? <HomePage /> : mainPlaceholder(`main view ${number}`),
  })),
  bottom: numberedViews("bottom", (number) => {
    const { title, content } = panelPlaceholder("Bottom", String(number));
    return { title, content: <Box p={12}>{content}</Box> };
  }),
};

/** The parts of the page that have tabs. */
export type TabArea = keyof typeof TAB_VIEWS;

/** Finds a view that can have a tab, whichever area it is in. */
export function findTabView(id: string) {
  return TAB_VIEWS.main.find(id) ?? TAB_VIEWS.bottom.find(id);
}

/** The sides of the page that have a panel and a bar with icons for its views. */
export type Side = "left" | "right";

/**
 * The views that each side panel has at first, in the order of their icons. The first one shows by default. An
 * icon can move to the other side, so no two views have the same id.
 */
export const SIDE_VIEWS: Record<Side, readonly IconView[]> = {
  left: [
    { ...panelPlaceholder("Left", "1"), icon: IconSquare },
    { ...panelPlaceholder("Left", "2"), icon: IconCircle },
    { ...panelPlaceholder("Left", "3"), icon: IconTriangle },
  ],
  right: [
    { ...panelPlaceholder("Right", "1"), icon: IconSquare },
    { ...panelPlaceholder("Right", "2"), icon: IconCircle },
    { ...panelPlaceholder("Right", "3"), icon: IconTriangle },
  ],
};

/** A view for every number from 1 up, with tabs for the first three. A new tab gets the lowest one left. */
function numberedViews(prefix: string, toView: (number: number) => Omit<View, "id">): TabViews {
  const toId = (number: number) => `${prefix}-${number}`;
  return {
    initialIds: [toId(1), toId(2), toId(3)],
    find: (id) => {
      const number = Number(/\d+$/.exec(id)?.[0]);
      return number > 0 && toId(number) === id ? { ...toView(number), id } : undefined;
    },
    nextId: (openIds) => {
      let number = 1;
      while (openIds.includes(toId(number))) number++;
      return toId(number);
    },
  };
}

function mainPlaceholder(name: string) {
  return (
    <Center h="100%">
      <Text c="dimmed">Placeholder for {name}</Text>
    </Center>
  );
}

function panelPlaceholder(side: string, number: string): View {
  const title = `${side} view ${number}`;
  const content = (
    <Text size="sm" c="dimmed">
      Placeholder for {title.toLowerCase()}
    </Text>
  );
  return { id: `${side.toLowerCase()}-${number}`, title, content };
}
