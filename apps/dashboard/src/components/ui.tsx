import { type ReactNode, type Ref, useId } from "react";

import { Button } from "@/ds/Button";
import { formatNumber } from "@/lib/format";

export type Row = Record<string, string | number | null>;

export const fmt = (value: string | number | null | undefined): string =>
  typeof value === "number" ? formatNumber(value) : (value ?? "—");

export const Panel = ({
  title,
  children,
  ref,
  focusable = false,
  named = false,
  aside,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  ref?: Ref<HTMLElement>;
  focusable?: boolean;
  named?: boolean;
}) => {
  const heading = useId();
  return (
    <section
      ref={ref}
      className="panel"
      {...(focusable || named ? { "aria-labelledby": heading } : {})}
      {...(focusable ? { tabIndex: -1 } : {})}
    >
      <div className="panel-head">
        <h2 id={heading}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
};

export const EMPTY_MESSAGE = "No data for this range. Try a wider range or fewer filters.";

type StatusProps = {
  loading: boolean;
  error?: string;
  /** Why the project's workspace cannot answer this at all, from `useEndpoint` or `useSeries`. */
  unsupported?: string;
  empty: boolean;
  stale?: boolean;
  refreshing?: boolean;
  onRetry?: () => void;
};

export const Status = ({ unsupported, ...progress }: StatusProps) => {
  if (unsupported === undefined) return <Progress {...progress} />;
  return (
    <>
      <p className="muted" role="status">
        {unsupported}
      </p>
      {progress.error === undefined ? null : <Progress {...progress} />}
    </>
  );
};

const Progress = ({
  loading,
  error,
  empty,
  stale = false,
  refreshing = false,
  onRetry,
}: Omit<StatusProps, "unsupported">) => {
  if (error !== undefined)
    return (
      <div className="state" role="alert">
        <p className="error">
          Could not load this: {error}
          {stale ? " Showing the last figures that loaded." : ""}
        </p>
        {onRetry === undefined ? null : <Button onClick={onRetry}>Retry</Button>}
      </div>
    );
  if (loading)
    return (
      <>
        <div className="skeleton" aria-hidden="true" />
        <span className="ds-sr" role="status">
          Loading
        </span>
      </>
    );
  if (refreshing)
    return (
      <span className="ds-sr" role="status">
        Updating
      </span>
    );
  return empty ? <p className="muted">{EMPTY_MESSAGE}</p> : null;
};
