import 'reflect-metadata';
import { config } from './config';
import { createApp } from './app';
import { createPool } from './db/db';
import { migrate } from './db/migrate';

async function bootstrap() {
  const pool = createPool();
  await migrate(pool);
  await pool.end();
  const app = await createApp();
  await app.listen(config.port, '0.0.0.0');
  console.log(`JLI backend listening on :${config.port}`);
}
bootstrap();
