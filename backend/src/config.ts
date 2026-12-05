import 'dotenv/config';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://jli:jli_dev_password@localhost:5440/jli',
  port: Number(process.env.PORT ?? 3001),
  encryptionKey: () => Buffer.from(required('APP_ENCRYPTION_KEY'), 'hex'),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  sessionHours: Number(process.env.SESSION_HOURS ?? 12),
  cookieName: 'jli_sid',
  storageDir: process.env.STORAGE_DIR ?? './storage',
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 200) * 1024 * 1024,
};
