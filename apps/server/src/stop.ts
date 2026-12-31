// Stopping is given a deadline, so that a release is never held up by one stuck connection (TR40).
import { errorFields, type Log } from './log.ts';

export const STOP_DEADLINE_MS = 5000;

export function stopWithin(
  close: () => Promise<void>,
  exit: (code: number) => void,
  log: Log,
  deadlineMs = STOP_DEADLINE_MS,
): void {
  const deadline = setTimeout(() => {
    log('error', 'stopTimedOut');
    exit(1);
  }, deadlineMs);
  close().then(
    () => {
      clearTimeout(deadline);
      exit(0);
    },
    (error: unknown) => {
      clearTimeout(deadline);
      log('error', 'stopFailed', errorFields(error));
      exit(1);
    },
  );
}
