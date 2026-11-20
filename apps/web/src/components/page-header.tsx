import type { ReactNode } from "react";
import { MobileBar } from "./mobile-bar";

/**
 * Page title with actions. On phones the title and actions move into the top bar (one
 * compact header like a native app); a description stays as a small line in the page.
 */
export function PageHeader({
  title,
  description,
  actions,
  mobileActions,
  mobileTitle,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Actions for the phone top bar when they differ from the desktop ones. */
  mobileActions?: ReactNode;
  /** A shorter title for the phone top bar. */
  mobileTitle?: string;
}) {
  return (
    <>
      <MobileBar title={mobileTitle ?? title} actions={mobileActions ?? actions} />
      <div className="mb-6 hidden flex-wrap items-end justify-between gap-3 md:flex">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
      {description && <p className="mb-3 text-xs text-muted-foreground md:hidden">{description}</p>}
    </>
  );
}
