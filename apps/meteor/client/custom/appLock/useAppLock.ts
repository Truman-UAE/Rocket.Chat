import { useUser, useSetting, useUserId } from '@rocket.chat/ui-contexts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { hashPassword, verifyPassword } from './hash';
import { IdleTracker } from './idle';
import {
	appLockActivityKey,
	appLockLockedKey,
	appLockRecordKey,
	DEFAULT_APP_LOCK_TIMEOUT_MINUTES,
	readActivity,
	readAppLockRecord,
	readLocked,
	removeAppLockRecord,
	writeActivity,
	writeAppLockRecord,
	writeLocked,
	type AppLockRecord,
} from './storage';

const ACTIVITY_WRITE_INTERVAL_MS = 5_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'touchend', 'keydown'] as const;

export type AppLockConfig = Pick<AppLockRecord, 'timeoutMinutes' | 'lockOnHidden'>;

export type AppLockContextValue = {
	enabled: boolean;
	configured: boolean;
	locked: boolean;
	config: AppLockConfig;
	saveConfig: (password: string, config: AppLockConfig) => Promise<void>;
	removeConfig: () => void;
	lockNow: () => void;
	unlock: (password: string) => Promise<boolean>;
};

const DEFAULT_CONFIG: AppLockConfig = {
	timeoutMinutes: DEFAULT_APP_LOCK_TIMEOUT_MINUTES,
	lockOnHidden: false,
};

const toTimestamp = (value: unknown): number | null => {
	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? null : value.getTime();
	}
	if (typeof value === 'number' && Number.isFinite(value)) {
		return value;
	}
	if (typeof value === 'string') {
		const parsed = Date.parse(value);
		return Number.isNaN(parsed) ? null : parsed;
	}
	if (value && typeof value === 'object' && '$date' in value) {
		return toTimestamp(value.$date);
	}
	return null;
};

export const useAppLock = (): AppLockContextValue => {
	const user = useUser();
	const storedUserId = useUserId();
	const enabled = useSetting('Custom_AppLock_Enabled', false);
	const userId = user?._id ?? storedUserId;
	const resetAt = toTimestamp(user?.appLockResetAt);

	const [record, setRecord] = useState<AppLockRecord | null>(() => (enabled && userId ? readAppLockRecord(userId) : null));
	const [locked, setLockedState] = useState<boolean>(() => Boolean(enabled && userId && readAppLockRecord(userId) && readLocked(userId)));
	const trackerRef = useRef<IdleTracker | undefined>(undefined);
	const resetAtRef = useRef(resetAt);

	useEffect(() => {
		resetAtRef.current = resetAt;
	}, [resetAt]);

	useEffect(() => {
		if (!enabled || !userId) {
			setRecord(null);
			setLockedState(false);
			return;
		}
		const stored = readAppLockRecord(userId);
		setRecord(stored);
		setLockedState(Boolean(stored) && readLocked(userId));
	}, [enabled, userId]);

	useEffect(() => {
		if (!enabled || !userId || !record) {
			return;
		}
		if (resetAt !== null && resetAt > record.resetAt) {
			removeAppLockRecord(userId);
			setRecord(null);
			setLockedState(false);
		}
	}, [enabled, record, resetAt, userId]);

	useEffect(() => {
		if (!enabled || !userId) {
			return;
		}

		const onStorage = (event: StorageEvent) => {
			if (event.key === appLockRecordKey(userId)) {
				const stored = readAppLockRecord(userId);
				setRecord(stored);
				if (!stored) {
					setLockedState(false);
				}
				return;
			}
			if (event.key === appLockLockedKey(userId)) {
				setLockedState(event.newValue === '1' && readAppLockRecord(userId) !== null);
				return;
			}
			if (event.key === appLockActivityKey(userId)) {
				const at = Number(event.newValue);
				if (Number.isFinite(at)) {
					trackerRef.current?.syncActivity(at);
				}
			}
		};

		window.addEventListener('storage', onStorage);
		return () => window.removeEventListener('storage', onStorage);
	}, [enabled, userId]);

	useEffect(() => {
		if (!enabled || !userId || !record || locked) {
			return;
		}

		const timeoutMs = record.timeoutMinutes * 60_000;
		const now = Date.now();
		const tracker = new IdleTracker(Math.max(now, readActivity(userId) ?? 0));
		trackerRef.current = tracker;

		let timer: ReturnType<typeof setTimeout> | undefined;
		let lastWrittenAt = 0;

		const lock = () => {
			writeLocked(userId, true);
			setLockedState(true);
		};

		const schedule = () => {
			clearTimeout(timer);
			const delay = Math.min(tracker.remainingMs(timeoutMs, Date.now()), MAX_TIMER_DELAY_MS);
			timer = setTimeout(() => {
				if (tracker.isLockDue(timeoutMs, Date.now())) {
					lock();
					return;
				}
				schedule();
			}, delay);
		};

		const onActivity = () => {
			const activityAt = Date.now();
			if (tracker.isLockDue(timeoutMs, activityAt)) {
				lock();
				return;
			}
			tracker.recordActivity(activityAt);
			if (activityAt - lastWrittenAt >= ACTIVITY_WRITE_INTERVAL_MS) {
				lastWrittenAt = activityAt;
				writeActivity(userId, activityAt);
			}
		};

		const onVisibilityChange = () => {
			if (document.visibilityState === 'hidden') {
				if (record.lockOnHidden) {
					lock();
				}
				return;
			}
			if (tracker.isLockDue(timeoutMs, Date.now())) {
				lock();
				return;
			}
			schedule();
		};

		ACTIVITY_EVENTS.forEach((eventName) => document.addEventListener(eventName, onActivity));
		window.addEventListener('focus', onActivity);
		document.addEventListener('visibilitychange', onVisibilityChange);
		schedule();

		return () => {
			clearTimeout(timer);
			ACTIVITY_EVENTS.forEach((eventName) => document.removeEventListener(eventName, onActivity));
			window.removeEventListener('focus', onActivity);
			document.removeEventListener('visibilitychange', onVisibilityChange);
			if (trackerRef.current === tracker) {
				trackerRef.current = undefined;
			}
		};
	}, [enabled, locked, record, userId]);

	const lockNow = useCallback(() => {
		if (!enabled || !userId || !record) {
			return;
		}
		writeLocked(userId, true);
		setLockedState(true);
	}, [enabled, record, userId]);

	const unlock = useCallback(
		async (password: string): Promise<boolean> => {
			if (!enabled || !userId || !record) {
				return false;
			}
			const valid = await verifyPassword(password, record);
			if (!valid) {
				return false;
			}
			const now = Date.now();
			writeActivity(userId, now);
			writeLocked(userId, false);
			setLockedState(false);
			return true;
		},
		[enabled, record, userId],
	);

	const saveConfig = useCallback(
		async (password: string, config: AppLockConfig): Promise<void> => {
			if (!enabled || !userId) {
				return;
			}
			const hashed = await hashPassword(password);
			const nextRecord: AppLockRecord = {
				version: 1,
				algorithm: hashed.algorithm,
				iterations: hashed.iterations,
				salt: hashed.salt,
				hash: hashed.hash,
				timeoutMinutes: config.timeoutMinutes,
				lockOnHidden: config.lockOnHidden,
				resetAt: resetAtRef.current ?? 0,
			};
			writeAppLockRecord(userId, nextRecord);
			writeActivity(userId, Date.now());
			writeLocked(userId, false);
			setRecord(nextRecord);
			setLockedState(false);
		},
		[enabled, userId],
	);

	const removeConfig = useCallback(() => {
		if (!enabled || !userId) {
			return;
		}
		removeAppLockRecord(userId);
		setRecord(null);
		setLockedState(false);
	}, [enabled, userId]);

	const config = useMemo<AppLockConfig>(
		() => (enabled && record ? { timeoutMinutes: record.timeoutMinutes, lockOnHidden: record.lockOnHidden } : DEFAULT_CONFIG),
		[enabled, record],
	);

	return useMemo(
		() => ({
			enabled: Boolean(enabled),
			configured: Boolean(enabled) && record !== null,
			locked: Boolean(enabled) && locked,
			config,
			saveConfig,
			removeConfig,
			lockNow,
			unlock,
		}),
		[config, enabled, lockNow, locked, record, removeConfig, saveConfig, unlock],
	);
};
