import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { Confidence, RowState } from '../domain/types';
import { formatKes } from './format';
import { CONFIDENCE_LABEL, EXCLUDE_LABEL, STATE_LABEL } from './strings';

export function Dialog({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const labelId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={labelId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={wide ? 'wide' : undefined}
    >
      {open && (
        <div className="dialog-body">
          <div className="dialog-head">
            <h2 id={labelId}>{title}</h2>
            <button type="button" className="btn small" onClick={onClose}>
              Close
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function Money({ cents, signed }: { cents: number; signed?: boolean }) {
  const text = formatKes(cents);
  return (
    <span className={`money${cents < 0 ? ' neg' : ''}`}>
      {signed && cents > 0 ? `+${text}` : text}
    </span>
  );
}

export function StateLabel({ state, reason }: { state: RowState; reason?: string | null }) {
  const word =
    state === 'excluded' && reason
      ? `Excluded: ${(EXCLUDE_LABEL[reason] ?? reason).toLowerCase()}`
      : (STATE_LABEL[state] ?? state);
  return <span className={`state ${state}`}>{word}</span>;
}

export function ConfBadge({ level }: { level: Confidence }) {
  return <span className={`conf ${level}`}>{CONFIDENCE_LABEL[level]}</span>;
}

export function Callout({
  kind = 'info',
  title,
  children,
}: {
  kind?: 'info' | 'warn' | 'bad' | 'ok';
  title?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`callout ${kind === 'info' ? '' : kind}`}
      role={kind === 'bad' ? 'alert' : undefined}
    >
      {title && <strong>{title}</strong>}
      {children}
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
  label,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  label: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <nav className="pager" aria-label={label}>
      <button type="button" className="btn" disabled={page <= 0} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span className="num">
        Page {page + 1} of {pages}
      </span>
      <button
        type="button"
        className="btn"
        disabled={page >= pages - 1}
        onClick={() => onPage(page + 1)}
      >
        Next
      </button>
    </nav>
  );
}

/** Moves focus to the page heading when the page changes, so keyboard and screen reader users start at the top. */
/** The first page of a visit keeps the keyboard where the browser put it (at the skip link); later pages move focus to their heading. */
let firstPage = true;

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title} · Paybill Reconcile`;
    if (firstPage) {
      firstPage = false;
      return;
    }
    ref.current?.focus({ preventScroll: false });
  }, [title]);
  return (
    <div className="page-head">
      <h1 ref={ref} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </div>
  );
}
