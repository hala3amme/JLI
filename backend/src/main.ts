import 'reflect-metadata';
import { config } from './config';
import { createApp } from './app';
import { ensureSuperAdmin } from './cli/create-admin';
import { createPool } from './db/db';
import { MinutesService } from './minutes/minutes.service';
import { migrate } from './db/migrate';

async function bootstrap() {
  const pool = createPool();
  await migrate(pool);
  const seeded = await ensureSuperAdmin(pool);
  if (seeded.created) {
    console.log(`Super admin created: "${seeded.username}". It must change its password and enrol 2FA on first login.`);
    if (seeded.generatedPassword) console.log(`Initial password (shown once, store it safely): ${seeded.generatedPassword}`);
  }
  await pool.end();
  const app = await createApp();
  await app.listen(config.port, '0.0.0.0');
  // 90-day audio retention: check hourly (a pg-boss job replaces this when the worker lands)
  const minutes = app.get(MinutesService);
  setInterval(() => minutes.purgeExpiredAudio().catch((e) => console.error('audio purge failed', e)), 3_600_000).unref();
  console.log(`JLI backend listening on :${config.port}`);
}
bootstrap();
