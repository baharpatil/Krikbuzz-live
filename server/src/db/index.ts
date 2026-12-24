import { AppConfig } from '../config.js';
import { StorageAdapter } from './adapter.js';
import { PostgresStorageAdapter } from './postgres.js';
import { SqliteStorageAdapter } from './sqlite.js';

export function createStorageAdapter(config: AppConfig): StorageAdapter {
  if (config.databaseUrl && /^postgres(ql)?:\/\//i.test(config.databaseUrl)) {
    return new PostgresStorageAdapter(config.databaseUrl);
  }
  return new SqliteStorageAdapter(config.sqlitePath);
}

export type { StorageAdapter } from './adapter.js';
export { DuplicateError } from './sqlite.js';
