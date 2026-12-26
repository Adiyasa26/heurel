import { createContext, use, type ComponentProps } from "react";

import { workspaceAreaProps } from "../lib/workspaceFocus";
import { Sidebar, SidebarRail } from "./ui/sidebar";

export interface AppSidebarWidth {
  readonly resizable: NonNullable<ComponentProps<typeof Sidebar>["resizable"]>;
  readonly resetWidth: () => void;
}

/** The app shell owns the width, so it stays the same when the page swaps one sidebar for another. */
export const AppSidebarWidthContext = createContext<AppSidebarWidth | null>(null);

/** The app's left sidebar. Threads and Learn both draw it, so they resize and collapse alike. */
export function AppSidebar({
  label,
  children,
  ...props
}: Omit<ComponentProps<typeof Sidebar>, "side" | "collapsible" | "resizable"> & {
  readonly label: string;
}) {
  const width = use(AppSidebarWidthContext);
  return (
    <Sidebar
      {...props}
      side="left"
      collapsible="offcanvas"
      {...workspaceAreaProps("sidebar", 0, label)}
      role="navigation"
      resizable={width?.resizable ?? false}
    >
      {children}
      <SidebarRail onDoubleClick={width?.resetWidth} />
    </Sidebar>
  );
}
