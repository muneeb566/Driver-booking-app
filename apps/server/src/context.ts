import type { Config } from './config.ts';
import type { Db } from './db.ts';
import type { SmsSender } from './services/sms.ts';

/** Pushes "something changed" signals to clients; clients then refetch over HTTP. */
export interface Notifier {
  toUser(userId: number, event: string, data: unknown): void;
  toAdmins(event: string, data: unknown): void;
}

export interface Ctx {
  db: Db;
  config: Config;
  notify: Notifier;
  sms: SmsSender;
}
