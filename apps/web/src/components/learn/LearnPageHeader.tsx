import { useGT } from "gt-react";
import type { ReactNode } from "react";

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
