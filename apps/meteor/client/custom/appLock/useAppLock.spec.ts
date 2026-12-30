import { webcrypto } from 'node:crypto';

import type { IUser } from '@rocket.chat/core-typings';
import { renderHook, act } from '@testing-library/react';

import { hashPassword } from './hash';
import { appLockLockedKey, readAppLockRecord, readLocked, writeAppLockRecord, writeLocked } from './storage';
import { useAppLock } from './useAppLock';

if (!globalThis.crypto?.subtle) {
	Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const mockState: { user: Partial<IUser> | null; userId: string | undefined; enabled: boolean } = {
	user: null,
	userId: undefined,
	enabled: true,
};

jest.mock('@rocket.chat/ui-contexts', () => ({
	useUser: () => mockState.user,
	useUserId: () => mockState.userId,
	useSetting: () => mockState.enabled,
}));

const USER_ID = 'john.doe';
const TIMEOUT_MS = 60_000;

const record = {
	version: 1 as const,
	algorithm: 'PBKDF2-SHA-256' as const,
	iterations: 1,
	salt: 'c2FsdA==',
	hash: 'aGFzaA==',
	timeoutMinutes: 1 as const,
	lockOnHidden: false,
	resetAt: 0,
};

const setVisibilityState = (value: DocumentVisibilityState) => {
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
	document.dispatchEvent(new Event('visibilitychange'));
};

describe('useAppLock', () => {
	beforeEach(() => {
		jest.useFakeTimers();
		jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
		window.localStorage.clear();
		mockState.user = { _id: USER_ID };
		mockState.userId = USER_ID;
		mockState.enabled = true;
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('locks after the idle timeout', () => {
		writeAppLockRecord(USER_ID, record);
		const { result } = renderHook(() => useAppLock());

		expect(result.current.locked).toBe(false);

		act(() => {
			jest.advanceTimersByTime(TIMEOUT_MS);
		});

		expect(result.current.locked).toBe(true);
	});

	it('resolves a persisted lock from the stored user id before user data arrives', () => {
		writeAppLockRecord(USER_ID, record);
		writeLocked(USER_ID, true);
		mockState.user = null;
		mockState.userId = USER_ID;

		const { result } = renderHook(() => useAppLock());

		expect(result.current.configured).toBe(true);
		expect(result.current.locked).toBe(true);
	});

	it('does not lock when the feature is disabled or no password is configured', () => {
		writeAppLockRecord(USER_ID, record);
		writeLocked(USER_ID, true);
		mockState.enabled = false;
		const { result: disabled } = renderHook(() => useAppLock());

		act(() => {
			jest.advanceTimersByTime(TIMEOUT_MS * 2);
		});

		expect(disabled.current.locked).toBe(false);

		mockState.enabled = true;
		window.localStorage.clear();
		const { result: unconfigured } = renderHook(() => useAppLock());

		act(() => {
			jest.advanceTimersByTime(TIMEOUT_MS * 2);
		});

		expect(unconfigured.current.locked).toBe(false);
	});

	it('releases a persisted lock when the feature is disabled', () => {
		writeAppLockRecord(USER_ID, record);
		writeLocked(USER_ID, true);
		const { result, rerender } = renderHook(() => useAppLock());

		expect(result.current.locked).toBe(true);

		mockState.enabled = false;
		rerender();

		expect(result.current.locked).toBe(false);
	});

	it('resets the countdown on user activity', () => {
		writeAppLockRecord(USER_ID, record);
		const { result } = renderHook(() => useAppLock());

		act(() => {
			jest.advanceTimersByTime(TIMEOUT_MS - 1000);
			document.dispatchEvent(new KeyboardEvent('keydown'));
		});
		act(() => {
			jest.advanceTimersByTime(2000);
		});

		expect(result.current.locked).toBe(false);

		act(() => {
			jest.advanceTimersByTime(TIMEOUT_MS - 1000);
		});

		expect(result.current.locked).toBe(true);
	});

	it('locks instead of resetting the countdown when focus returns after the timeout elapsed', () => {
		writeAppLockRecord(USER_ID, record);
		const { result } = renderHook(() => useAppLock());

		act(() => {
			jest.setSystemTime(Date.now() + TIMEOUT_MS + 1000);
			window.dispatchEvent(new Event('focus'));
		});

		expect(result.current.locked).toBe(true);
	});

	it('locks immediately on hidden when lockOnHidden is enabled', () => {
		writeAppLockRecord(USER_ID, { ...record, lockOnHidden: true });
		const { result } = renderHook(() => useAppLock());

		act(() => {
			setVisibilityState('hidden');
		});

		expect(result.current.locked).toBe(true);
	});

	it('locks after the timeout elapsed while the tab was hidden', () => {
		writeAppLockRecord(USER_ID, record);
		const { result } = renderHook(() => useAppLock());

		act(() => {
			setVisibilityState('hidden');
			jest.setSystemTime(Date.now() + TIMEOUT_MS + 1000);
			setVisibilityState('visible');
		});

		expect(result.current.locked).toBe(true);
	});

	it('clears the local record when the admin reset marker is newer', () => {
		writeAppLockRecord(USER_ID, { ...record, resetAt: 1000 });
		mockState.user = { _id: USER_ID, appLockResetAt: new Date(2000) };

		const { result } = renderHook(() => useAppLock());

		expect(result.current.configured).toBe(false);
		expect(result.current.locked).toBe(false);
		expect(readAppLockRecord(USER_ID)).toBeNull();
	});

	it('keeps the local record when the reset marker is not newer', () => {
		writeAppLockRecord(USER_ID, { ...record, resetAt: 2000 });
		mockState.user = { _id: USER_ID, appLockResetAt: new Date(2000) };

		const { result } = renderHook(() => useAppLock());

		expect(result.current.configured).toBe(true);
	});

	it('saves and removes the configuration', async () => {
		const { result } = renderHook(() => useAppLock());

		await act(async () => {
			await result.current.saveConfig('secret-123', { timeoutMinutes: 15, lockOnHidden: true });
		});

		expect(result.current.configured).toBe(true);
		expect(readAppLockRecord(USER_ID)).toMatchObject({ timeoutMinutes: 15, lockOnHidden: true, resetAt: 0 });

		act(() => {
			result.current.removeConfig();
		});

		expect(result.current.configured).toBe(false);
		expect(readAppLockRecord(USER_ID)).toBeNull();
		expect(readLocked(USER_ID)).toBe(false);
	});

	it('syncs the locked state from another tab', () => {
		writeAppLockRecord(USER_ID, record);
		const { result } = renderHook(() => useAppLock());

		act(() => {
			writeLocked(USER_ID, true);
			window.dispatchEvent(new StorageEvent('storage', { key: appLockLockedKey(USER_ID), newValue: '1' }));
		});

		expect(result.current.locked).toBe(true);
	});

	it('unlocks with the correct password and rejects a wrong one', async () => {
		const hashed = await hashPassword('secret-123');
		writeAppLockRecord(USER_ID, { ...record, ...hashed });
		writeLocked(USER_ID, true);

		const { result } = renderHook(() => useAppLock());
		expect(result.current.locked).toBe(true);

		await act(async () => {
			expect(await result.current.unlock('wrong-password')).toBe(false);
		});
		expect(result.current.locked).toBe(true);

		await act(async () => {
			expect(await result.current.unlock('secret-123')).toBe(true);
		});
		expect(result.current.locked).toBe(false);
	});
});
