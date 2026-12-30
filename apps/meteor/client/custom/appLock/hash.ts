export const APP_LOCK_ALGORITHM = 'PBKDF2-SHA-256' as const;

export const PBKDF2_ITERATIONS = 310_000;
export const MAX_PBKDF2_ITERATIONS = 1_000_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

export type AppLockPasswordHash = {
	algorithm: typeof APP_LOCK_ALGORITHM;
	iterations: number;
	salt: string;
	hash: string;
};

const encodeBase64 = (bytes: Uint8Array): string => {
	let binary = '';
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
};

const decodeBase64 = (value: string): Uint8Array | null => {
	try {
		const binary = atob(value);
		if (!binary) {
			return null;
		}
		return Uint8Array.from(binary, (char) => char.charCodeAt(0));
	} catch {
		return null;
	}
};

const deriveBits = async (password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array | null> => {
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) {
		return null;
	}

	try {
		const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
		const bits = await subtle.deriveBits({ name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' }, key, HASH_BITS);
		return new Uint8Array(bits);
	} catch {
		return null;
	}
};

export const isSubtleCryptoAvailable = (): boolean => Boolean(globalThis.crypto?.subtle);

export const hashPassword = async (password: string): Promise<AppLockPasswordHash> => {
	const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	const derived = await deriveBits(password, salt, PBKDF2_ITERATIONS);

	if (!derived) {
		throw new Error('Subtle crypto is not available');
	}

	return {
		algorithm: APP_LOCK_ALGORITHM,
		iterations: PBKDF2_ITERATIONS,
		salt: encodeBase64(salt),
		hash: encodeBase64(derived),
	};
};

export const verifyPassword = async (
	password: string,
	record: Pick<AppLockPasswordHash, 'salt' | 'hash' | 'iterations'>,
): Promise<boolean> => {
	if (!record || !Number.isInteger(record.iterations) || record.iterations <= 0 || record.iterations > MAX_PBKDF2_ITERATIONS) {
		return false;
	}

	const salt = decodeBase64(record.salt);
	const expected = decodeBase64(record.hash);
	if (!salt || !expected) {
		return false;
	}

	const derived = await deriveBits(password, salt, record.iterations);
	if (!derived || derived.length !== expected.length) {
		return false;
	}

	let diff = 0;
	for (let index = 0; index < derived.length; index += 1) {
		diff |= derived[index] ^ expected[index];
	}
	return diff === 0;
};
