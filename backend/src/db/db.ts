import { Global, Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, PoolClient, types } from 'pg';

// DATE columns are plain calendar days: keep them as 'YYYY-MM-DD' strings so server time zone never shifts them.
types.setTypeParser(1082, (v: string) => v);
import { config } from '../config';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export const PG_POOL = 'PG_POOL';

export function createPool(url = config.databaseUrl) {
  return new Pool({ connectionString: url, max: 10 });
}

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly db: Db;
  constructor(@Inject(PG_POOL) readonly pool: Pool) {
    this.db = drizzle(pool, { schema });
  }
  /** Run work in one transaction; audit rows written with the same tx are atomic with the action. */
  tx<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => fn(tx as unknown as Db));
  }
  /** Raw-SQL transaction on one pooled connection. Rolls back if the callback throws. */
  async withClient<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  async onModuleDestroy() {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [{ provide: PG_POOL, useFactory: () => createPool() }, DbService],
  exports: [DbService],
})
export class DbModule {}
