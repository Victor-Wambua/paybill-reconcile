export type ErrorCode =
  | 'period_closed'
  | 'duplicate_file'
  | 'bad_file'
  | 'bad_mapping'
  | 'needs_ack'
  | 'control_total'
  | 'not_found'
  | 'invalid'
  | 'reserved_name'
  | 'no_accounts'
  | 'no_period'
  | 'row_not_open'
  | 'imbalance'
  | 'integrity'
  | 'storage_newer'
  | 'internal';

/** An error whose message is safe to show to the person using the app. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Turns a database abort into a message a person can act on. Anything unknown becomes a generic message. */
export function mapDbError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('period_closed'))
    return new AppError(
      'period_closed',
      'This period is closed. Reopen it, with a reason, to change it.',
    );
  if (msg.includes('row_not_open'))
    return new AppError(
      'row_not_open',
      'This payment has already been decided. Undo that decision first.',
    );
  if (msg.includes('append_only'))
    return new AppError(
      'integrity',
      'The decision log cannot be edited. Record a new decision instead.',
    );
  return new AppError(
    'internal',
    'Something went wrong and nothing was changed. Try again, and export your work if it keeps happening.',
  );
}
