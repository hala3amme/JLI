import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { parse } from '../src/common/parse';

describe('parse', () => {
  const schema = z.object({ n: z.number().min(1, 'الرقم صغير') });

  it('returns typed data when valid', () => {
    expect(parse(schema, { n: 3 })).toEqual({ n: 3 });
  });

  it('throws a 400 carrying the first Arabic message and every issue', () => {
    try {
      parse(schema, { n: 0 });
      fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const body = (e as BadRequestException).getResponse() as { message: string; issues: unknown[] };
      expect(body.message).toBe('الرقم صغير');
      expect(body.issues).toHaveLength(1);
    }
  });

  it('falls back to a generic message when an issue has none', () => {
    const empty = { safeParse: () => ({ success: false, error: { issues: [] } }) } as never;
    try {
      parse(empty, {});
      fail('should throw');
    } catch (e) {
      expect(((e as BadRequestException).getResponse() as { message: string }).message).toBe('بيانات غير صالحة');
    }
  });
});

describe('config', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    jest.resetModules();
  });

  it('reads the encryption key as 32 raw bytes', () => {
    const { config } = require('../src/config');
    expect(config.encryptionKey()).toHaveLength(32);
  });

  it('refuses to run without an encryption key', () => {
    process.env.APP_ENCRYPTION_KEY = ''; // blank, so dotenv leaves it alone
    jest.resetModules();
    const { config } = require('../src/config');
    expect(() => config.encryptionKey()).toThrow(/APP_ENCRYPTION_KEY/);
  });

  it('applies defaults and honours overrides', () => {
    delete process.env.PORT;
    delete process.env.SESSION_HOURS;
    delete process.env.DATABASE_URL;
    jest.resetModules();
    let { config } = require('../src/config');
    expect(config.port).toBe(3001);
    expect(config.sessionHours).toBe(12);
    expect(config.databaseUrl).toContain('5440');
    process.env.PORT = '4000';
    process.env.SESSION_HOURS = '2';
    process.env.COOKIE_SECURE = 'true';
    jest.resetModules();
    ({ config } = require('../src/config'));
    expect(config.port).toBe(4000);
    expect(config.sessionHours).toBe(2);
    expect(config.cookieSecure).toBe(true);
  });
});
