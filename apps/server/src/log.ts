// Structured JSON logs. Never pass hands, tokens or join codes (TR35).
export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;
export type Log = (level: 'info' | 'warn' | 'error', event: string, fields?: LogFields) => void;

export const jsonLog: Log = (level, event, fields) => {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`);
};

/** What may be logged about an unexpected error. */
export const errorFields = (error: unknown): LogFields =>
  error instanceof Error ? { error: error.name, stack: error.stack } : { error: typeof error };
