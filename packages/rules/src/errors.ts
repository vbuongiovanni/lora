/**
 * A state that correct software cannot reach. It is thrown, never returned as a rejected move,
 * so the server can alert on it.
 */
export class RulesInvariantError extends Error {
  readonly code: 'allPassed';

  constructor(code: 'allPassed', message: string) {
    super(message);
    this.name = 'RulesInvariantError';
    this.code = code;
  }
}

/** A saved game that this release cannot read (TR5). */
export class SavedGameError extends Error {
  readonly code: 'unknownVersion' | 'malformed';

  constructor(code: 'unknownVersion' | 'malformed', message: string) {
    super(message);
    this.name = 'SavedGameError';
    this.code = code;
  }
}
