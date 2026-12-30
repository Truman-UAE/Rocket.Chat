import { webcrypto } from 'node:crypto';

import { hashPassword, verifyPassword } from './hash';

if (!globalThis.crypto?.subtle) {
	Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

describe('app lock password hashing', () => {
	it('hashes with a unique salt and verifies the password', async () => {
		const first = await hashPassword('secret-123');
		const second = await hashPassword('secret-123');

		expect(first.algorithm).toBe('PBKDF2-SHA-256');
		expect(first.iterations).toBeGreaterThan(0);
		expect(first.salt).not.toBe(second.salt);
		expect(first.hash).not.toBe(second.hash);
		expect(first.hash).not.toContain('secret-123');
		expect(await verifyPassword('secret-123', first)).toBe(true);
	});

	it('rejects a wrong password', async () => {
		const record = await hashPassword('secret-123');

		expect(await verifyPassword('secret-124', record)).toBe(false);
	});

	it('uses the salt and iterations stored with the record', async () => {
		const record = await hashPassword('secret-123');

		expect(await verifyPassword('secret-123', { ...record, iterations: record.iterations - 1 })).toBe(false);
		expect(await verifyPassword('secret-123', { ...record, salt: `${record.salt}A` })).toBe(false);
	});

	it('returns false for malformed records instead of throwing', async () => {
		expect(await verifyPassword('secret', { salt: '!!!', hash: '!!!', iterations: 10 })).toBe(false);
		expect(await verifyPassword('secret', { salt: '', hash: '', iterations: 0 })).toBe(false);
		expect(await verifyPassword('secret', { salt: 'c2FsdA==', hash: 'aGFzaA==', iterations: 2 ** 40 })).toBe(false);
	});
});
