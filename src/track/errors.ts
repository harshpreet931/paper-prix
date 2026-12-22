export type TrackErrorCode = 'too-small' | 'bad-code';
/** `message` for 'too-small' is ready to show to the player. */
export class TrackError extends Error {
  readonly code: TrackErrorCode;
  constructor(code: TrackErrorCode, message: string) { super(message); this.name = 'TrackError'; this.code = code; }
}
