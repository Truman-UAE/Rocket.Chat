import { ServerEvents } from '@rocket.chat/models';

export const EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS = 5;
export const EMERGENCY_WIPE_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const EMERGENCY_WIPE_BASE_LOCKOUT_MS = 60_000;
export const EMERGENCY_WIPE_MAX_LOCKOUT_MS = 15 * 60 * 1000;
export const EMERGENCY_WIPE_VERIFICATION_WINDOW_MS = 60_000;
export const EMERGENCY_WIPE_MAX_VERIFICATIONS_PER_WINDOW = 20;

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
		ServerEvents.countEventsByTypeAndIpSince('emergency-wipe.attempt', ip, since),
		ServerEvents.findLastEventByTypeAndIp('emergency-wipe.attempt', ip),
		ServerEvents.countEventsByTypeSince('emergency-wipe.attempt', since),
		ServerEvents.findLastEventByType('emergency-wipe.attempt'),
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

export async function hasEmergencyWipeVerificationBudget(now: Date): Promise<boolean> {
	const windowStart = new Date(now.getTime() - EMERGENCY_WIPE_VERIFICATION_WINDOW_MS);
	const attempts = await ServerEvents.countEventsByTypeSince('emergency-wipe.attempt', windowStart);
	return attempts <= EMERGENCY_WIPE_MAX_VERIFICATIONS_PER_WINDOW;
}

export async function getEmergencyWipeVerificationRetryAfter(now: Date): Promise<number> {
	const windowStart = new Date(now.getTime() - EMERGENCY_WIPE_VERIFICATION_WINDOW_MS);
	const oldestAttempt = await ServerEvents.findOldestEventByTypeSince('emergency-wipe.attempt', windowStart);
	if (!oldestAttempt) {
		return 1;
	}

	const remainingMs = oldestAttempt.ts.getTime() + EMERGENCY_WIPE_VERIFICATION_WINDOW_MS - now.getTime();
	return Math.max(1, Math.ceil(remainingMs / 1000));
}

export async function recordEmergencyWipeAttempt({ ip, useragent }: { ip: string; useragent: string }): Promise<string> {
	const result = await ServerEvents.createAuditServerEvent(
		'emergency-wipe.attempt',
		{ ip, useragent },
		{ type: 'system', reason: 'emergency-wipe', ip },
	);
	return result.insertedId;
}

export async function discardEmergencyWipeAttempt(attemptId: string): Promise<void> {
	await ServerEvents.removeById(attemptId);
}

export async function recordEmergencyWipeFailure({ ip, useragent }: { ip: string; useragent: string }): Promise<void> {
	await ServerEvents.createAuditServerEvent('emergency-wipe.failed', { ip, useragent }, { type: 'system', reason: 'emergency-wipe', ip });
}
