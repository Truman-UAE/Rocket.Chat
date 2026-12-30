import {
	APP_LOCK_STORAGE_PREFIX,
	appLockActivityKey,
	appLockLockedKey,
	appLockRecordKey,
	readActivity,
	readAppLockRecord,
	readLocked,
	removeAppLockRecord,
	writeActivity,
	writeAppLockRecord,
	writeLocked,
} from './storage';

const USER_ID = 'john.doe';

const record = {
	version: 1 as const,
	algorithm: 'PBKDF2-SHA-256' as const,
	iterations: 310_000,
	salt: 'c2FsdA==',
	hash: 'aGFzaA==',
	timeoutMinutes: 5 as const,
	lockOnHidden: false,
	resetAt: 1234,
};

describe('app lock storage', () => {
	beforeEach(() => {
		window.localStorage.clear();
	});

	it('stores a record per user', () => {
		writeAppLockRecord(USER_ID, record);

		expect(readAppLockRecord(USER_ID)).toEqual(record);
		expect(readAppLockRecord('other.user')).toBeNull();
		expect(appLockRecordKey(USER_ID)).toContain(APP_LOCK_STORAGE_PREFIX);
		expect(window.localStorage.getItem(appLockRecordKey(USER_ID))).not.toBeNull();
	});

	it('falls back to safe defaults for invalid optional config', () => {
		window.localStorage.setItem(
			appLockRecordKey(USER_ID),
			JSON.stringify({ ...record, timeoutMinutes: 99, lockOnHidden: 'yes', resetAt: 'nope' }),
		);

		expect(readAppLockRecord(USER_ID)).toEqual({ ...record, timeoutMinutes: 5, lockOnHidden: false, resetAt: 0 });
	});

	it('ignores corrupted or unknown records', () => {
		window.localStorage.setItem(appLockRecordKey(USER_ID), 'not-json');
		expect(readAppLockRecord(USER_ID)).toBeNull();

		window.localStorage.setItem(appLockRecordKey(USER_ID), JSON.stringify({ ...record, version: 2 }));
		expect(readAppLockRecord(USER_ID)).toBeNull();

		window.localStorage.setItem(appLockRecordKey(USER_ID), JSON.stringify({ ...record, hash: '' }));
		expect(readAppLockRecord(USER_ID)).toBeNull();
	});

	it('removes the record and the locked flag together', () => {
		writeAppLockRecord(USER_ID, record);
		writeLocked(USER_ID, true);

		expect(readLocked(USER_ID)).toBe(true);

		removeAppLockRecord(USER_ID);

		expect(readAppLockRecord(USER_ID)).toBeNull();
		expect(readLocked(USER_ID)).toBe(false);
		expect(window.localStorage.getItem(appLockLockedKey(USER_ID))).toBeNull();
	});

	it('stores the shared activity timestamp', () => {
		expect(readActivity(USER_ID)).toBeNull();

		writeActivity(USER_ID, 123456);

		expect(readActivity(USER_ID)).toBe(123456);
		expect(window.localStorage.getItem(appLockActivityKey(USER_ID))).toBe('123456');
	});
});
