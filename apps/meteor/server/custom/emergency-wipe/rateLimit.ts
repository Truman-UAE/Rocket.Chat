import { ServerEvents } from '@rocket.chat/models';

export const EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS = 5;
export const EMERGENCY_WIPE_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const EMERGENCY_WIPE_BASE_LOCKOUT_MS = 60_000;
export const EMERGENCY_WIPE_MAX_LOCKOUT_MS = 15 * 60 * 1000;

export type EmergencyWipeLockout = {
	locked: boolean;
	retryAfterSeconds: number;
};

export function computeEmergencyWipeLockout({
	failedAttempts,
	lastFailedAt,
	now,
}: {
	failedAttempts: number;
	lastFailedAt: Date | null;
	now: Date;
}): EmergencyWipeLockout {
	if (failedAttempts < EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS || !lastFailedAt) {
		return { locked: false, retryAfterSeconds: 0 };
	}

	const exponent = failedAttempts - EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS;
	const lockoutMs = Math.min(EMERGENCY_WIPE_MAX_LOCKOUT_MS, EMERGENCY_WIPE_BASE_LOCKOUT_MS * 2 ** exponent);
	const remainingMs = lastFailedAt.getTime() + lockoutMs - now.getTime();

	if (remainingMs <= 0) {
		return { locked: false, retryAfterSeconds: 0 };
	}

	return { locked: true, retryAfterSeconds: Math.ceil(remainingMs / 1000) };
}

export function mostRestrictiveLockout(...lockouts: EmergencyWipeLockout[]): EmergencyWipeLockout {
	return lockouts.reduce<EmergencyWipeLockout>(
		(selected, current) =>
			current.locked && (!selected.locked || current.retryAfterSeconds > selected.retryAfterSeconds) ? current : selected,
		{ locked: false, retryAfterSeconds: 0 },
	);
}

export async function getEmergencyWipeLockout(ip: string, now: Date): Promise<EmergencyWipeLockout> {
	const windowStart = new Date(now.getTime() - EMERGENCY_WIPE_FAILURE_WINDOW_MS);
	const lastSuccess = await ServerEvents.findLastEventByType('emergency-wipe.performed');
	const since = lastSuccess && lastSuccess.ts > windowStart ? lastSuccess.ts : windowStart;

	const [failedAttempts, lastFailed, globalFailedAttempts, lastGlobalFailed] = await Promise.all([
		ServerEvents.countEventsByTypeAndIpSince('emergency-wipe.failed', ip, since),
		ServerEvents.findLastEventByTypeAndIp('emergency-wipe.failed', ip),
		ServerEvents.countEventsByTypeSince('emergency-wipe.failed', since),
		ServerEvents.findLastEventByType('emergency-wipe.failed'),
	]);

	return mostRestrictiveLockout(
		computeEmergencyWipeLockout({
			failedAttempts,
			lastFailedAt: lastFailed?.ts ?? null,
			now,
		}),
		computeEmergencyWipeLockout({
			failedAttempts: globalFailedAttempts,
			lastFailedAt: lastGlobalFailed?.ts ?? null,
			now,
		}),
	);
}

export async function recordEmergencyWipeFailure({ ip, useragent }: { ip: string; useragent: string }): Promise<void> {
	await ServerEvents.insertOne({
		t: 'emergency-wipe.failed',
		ts: new Date(),
		ip,
		actor: { type: 'system', reason: 'emergency-wipe' },
		data: [
			{ key: 'ip', value: ip },
			{ key: 'useragent', value: useragent },
		],
	});
}
