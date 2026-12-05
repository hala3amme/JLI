import { decrypt, encrypt, generateRecoveryCodes, hashPassword, randomToken, sha256, verifyPassword } from '../src/common/crypto';

describe('crypto helpers', () => {
  it('hashes passwords with argon2 and verifies them', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h).toMatch(/^\$argon2/);
    expect(await verifyPassword(h, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(h, 'wrong')).toBe(false);
  });

  it('treats a malformed or placeholder hash as a failed verification instead of throwing', async () => {
    expect(await verifyPassword('!', 'anything')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'anything')).toBe(false);
  });

  it('salts: the same password never hashes to the same string', async () => {
    expect(await hashPassword('same')).not.toEqual(await hashPassword('same'));
  });

  it('encrypts and decrypts, with a fresh nonce each time', () => {
    const a = encrypt('JBSWY3DPEHPK3PXP');
    const b = encrypt('JBSWY3DPEHPK3PXP');
    expect(a).not.toEqual(b);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decrypt(a)).toBe('JBSWY3DPEHPK3PXP');
    expect(decrypt(encrypt('عربي'))).toBe('عربي');
  });

  it('refuses ciphertext that was altered', () => {
    const parts = encrypt('secret').split('.');
    const ct = Buffer.from(parts[2], 'base64');
    ct[0] ^= 1;
    parts[2] = ct.toString('base64');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });

  it('produces stable SHA-256 hex digests', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('generates unguessable, unique tokens', () => {
    const t = new Set(Array.from({ length: 50 }, randomToken));
    expect(t.size).toBe(50);
    expect([...t][0].length).toBeGreaterThanOrEqual(43);
  });

  it('generates eight distinct recovery codes in xxxxx-xxxxx form', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    codes.forEach((c) => expect(c).toMatch(/^[0-9a-f]{5}-[0-9a-f]{5}$/));
    expect(generateRecoveryCodes(3)).toHaveLength(3);
  });
});
