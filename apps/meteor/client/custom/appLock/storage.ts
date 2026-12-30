import { MAX_PBKDF2_ITERATIONS } from './hash';

export const APP_LOCK_STORAGE_PREFIX = 'Custom_AppLock';

export const APP_LOCK_TIMEOUTS = [1, 5, 15, 30] as const;
export type AppLockTimeout = (typeof APP_LOCK_TIMEOUTS)[number];
export const DEFAULT_APP_LOCK_TIMEOUT_MINUTES: AppLockTimeout = 5;

export const MIN_APP_LOCK_PASSWORD_LENGTH = 6;
export const MAX_APP_LOCK_PASSWORD_LENGTH = 128;

export type AppLockRecord = {
	version: 1;
	algorithm: 'PBKDF2-SHA-256';
	iterations: number;
	salt: string;
	hash: string;
	timeoutMinutes: AppLockTimeout;
	lockOnHidden: boolean;
	resetAt: number;
};

export const appLockRecordKey = (userId: string): string => `${APP_LOCK_STORAGE_PREFIX}:${userId}`;
export const appLockLockedKey = (userId: string): string => `${APP_LOCK_STORAGE_PREFIX}_Locked:${userId}`;
export const appLockActivityKey = (userId: string): string => `${APP_LOCK_STORAGE_PREFIX}_Activity:${userId}`;

const getStorage = (): Storage | undefined => {
	try {
		return typeof window === 'undefined' ? undefined : window.localStorage;
	} catch {
		return undefined;
	}
};

const readItem = (key: string): string | null => {
	try {
		return getStorage()?.getItem(key) ?? null;
	} catch {
		return null;
	}
};

const writeItem = (key: string, value: string): void => {
	try {
		getStorage()?.setItem(key, value);
	} catch {
		// Storage can be unavailable or full; the lock still works in memory until the next reload.
	}
};

const removeItem = (key: string): void => {
	try {
		getStorage()?.removeItem(key);
	} catch {
		// Storage can be unavailable; nothing to remove.
	}
};

export const isAppLockTimeout = (value: unknown): value is AppLockTimeout => APP_LOCK_TIMEOUTS.includes(value as AppLockTimeout);

export const readAppLockRecord = (userId: string): AppLockRecord | null => {
	const raw = readItem(appLockRecordKey(userId));
	if (!raw) {
		return null;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}

	if (!parsed || typeof parsed !== 'object') {
		return null;
	}

	const value = parsed as Record<string, unknown>;
	if (value.version !== 1 || value.algorithm !== 'PBKDF2-SHA-256') {
		return null;
	}
	if (
		typeof value.iterations !== 'number' ||
		!Number.isInteger(value.iterations) ||
		value.iterations <= 0 ||
		value.iterations > MAX_PBKDF2_ITERATIONS
	) {
		return null;
	}
	if (typeof value.salt !== 'string' || !value.salt || typeof value.hash !== 'string' || !value.hash) {
		return null;
	}

	return {
		version: 1,
		algorithm: 'PBKDF2-SHA-256',
		iterations: value.iterations,
		salt: value.salt,
		hash: value.hash,
		timeoutMinutes: isAppLockTimeout(value.timeoutMinutes) ? value.timeoutMinutes : DEFAULT_APP_LOCK_TIMEOUT_MINUTES,
		lockOnHidden: typeof value.lockOnHidden === 'boolean' ? value.lockOnHidden : false,
		resetAt: typeof value.resetAt === 'number' && Number.isFinite(value.resetAt) ? value.resetAt : 0,
	};
};

export const writeAppLockRecord = (userId: string, record: AppLockRecord): void => {
	writeItem(appLockRecordKey(userId), JSON.stringify(record));
};

export const removeAppLockRecord = (userId: string): void => {
	removeItem(appLockRecordKey(userId));
	removeItem(appLockLockedKey(userId));
};

export const readLocked = (userId: string): boolean => readItem(appLockLockedKey(userId)) === '1';

export const writeLocked = (userId: string, locked: boolean): void => {
	if (locked) {
		writeItem(appLockLockedKey(userId), '1');
		return;
	}
	removeItem(appLockLockedKey(userId));
};

export const readActivity = (userId: string): number | null => {
	const value = Number(readItem(appLockActivityKey(userId)));
	return Number.isFinite(value) && value > 0 ? value : null;
};

export const writeActivity = (userId: string, at: number): void => {
	writeItem(appLockActivityKey(userId), String(at));
};
