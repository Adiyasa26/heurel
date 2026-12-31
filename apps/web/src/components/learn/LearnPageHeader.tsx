import { useGT } from "gt-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { LearnHeaderBrand } from "../sidebar/SidebarChrome";
import { useOptionalSidebarVisibility } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

/**
 * The start of every Learn page header: the brand and history while no sidebar shows them, then
 * the page's breadcrumb.
 */
export function LearnHeading({
  hasSidebar,
  children,
  className,
}: {
  /** Without a sidebar the header always carries the brand. */
  readonly hasSidebar: boolean;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const gt = useGT();
  const sidebarShown = useOptionalSidebarVisibility();
  const showBrand = !hasSidebar || sidebarShown !== true;
  return (
    <div
      className={cn(
        "@container/learn-heading flex min-w-0 flex-1 items-center gap-2 max-sm:gap-1",
        className,
      )}
    >
      <WorkspaceBreadcrumb
        ariaLabel={gt`Library breadcrumb`}
        className="flex-1 overflow-clip [overflow-clip-margin:2px]"
      >
        {showBrand ? (
          <>
            <WorkspaceBreadcrumbItem className="shrink-0">
              <LearnHeaderBrand showHistory={isElectron} />
            </WorkspaceBreadcrumbItem>
            <LearnBreadcrumbSeparator className="@max-[5rem]/learn-heading:hidden" />
          </>
        ) : null}
        {children}
      </WorkspaceBreadcrumb>
    </div>
  );
}

export function LearnBreadcrumbSeparator({ className }: { readonly className?: string }) {
  return (
    <WorkspaceBreadcrumbSeparator {...(className ? { className } : {})}>
      <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
    </WorkspaceBreadcrumbSeparator>
  );
}

/** A breadcrumb step that leads back to its page. */
export function LearnBreadcrumbButton({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors [-webkit-app-region:no-drag] hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <WorkspaceBreadcrumbText>{children}</WorkspaceBreadcrumbText>
    </button>
  );
}

/** Library and course planning share this header: brand, breadcrumb, then page actions. */
export function LearnPageHeader({
  hasSidebar,
  breadcrumb,
  actions,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<"header">, "children"> & {
  /** `false` puts the brand where a page with a sidebar shows it, so it never moves between them. */
  readonly hasSidebar: boolean;
  readonly breadcrumb: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <WorkspacePageHeader
      data-slot="learn-workspace-header"
      electron={isElectron}
      reserveNativeControls={isElectron}
      hasSidebar={hasSidebar}
      className={cn(
        "relative justify-between max-sm:gap-1",
        !hasSidebar && "sm:pl-(--workspace-titlebar-content-left)",
        className,
      )}
      {...props}
    >
      <LearnHeading hasSidebar={hasSidebar}>{breadcrumb}</LearnHeading>
      {actions ? (
        <div className="relative z-10 flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
          {actions}
        </div>
      ) : null}
    </WorkspacePageHeader>
  );
}
