import { Global, Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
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
