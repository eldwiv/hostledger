import type { Db } from '../lib/types';

/** Where the workspace document lives: this browser, or the signed-in host's account. */
export interface Store {
  kind: 'browser' | 'account';
  load(): Promise<Db>;
  /** Resolves once this document (or a newer one) is saved. Rejects with SaveError. */
  save(db: Db): Promise<void>;
  /** Tries a failed save again. */
  retry(): Promise<void>;
  hasUnsaved(): boolean;
}

/** A save failure whose message can be shown to the user as-is. */
export class SaveError extends Error {}
