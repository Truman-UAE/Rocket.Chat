import { describe, it } from 'node:test';

import { expect } from 'chai';

import {
	computeEmergencyWipeLockout,
	EMERGENCY_WIPE_BASE_LOCKOUT_MS,
	EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS,
	mostRestrictiveLockout,
} from './rateLimit';

describe('emergency wipe lockout', () => {
	const now = new Date('2026-12-30T10:00:00.000Z');

	it('does not lock below the attempt threshold', () => {
		expect(
			computeEmergencyWipeLockout({
				attempts: EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS - 1,
				lastAttemptAt: now,
				now,
			}),
		).to.deep.equal({ locked: false, retryAfterSeconds: 0 });
	});

	it('locks for the base duration after reaching the threshold', () => {
		const lastFailedAt = new Date(now.getTime() - 10_000);

		expect(
			computeEmergencyWipeLockout({
				attempts: EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS,
				lastAttemptAt: lastFailedAt,
				now,
			}),
		).to.deep.equal({ locked: true, retryAfterSeconds: Math.ceil((EMERGENCY_WIPE_BASE_LOCKOUT_MS - 10_000) / 1000) });
	});

	it('doubles the lockout for each extra failure and unlocks after it expires', () => {
		const lastFailedAt = new Date(now.getTime() - 10_000);

		expect(
			computeEmergencyWipeLockout({
				attempts: EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS + 1,
				lastAttemptAt: lastFailedAt,
				now,
			}),
		).to.deep.equal({ locked: true, retryAfterSeconds: Math.ceil((EMERGENCY_WIPE_BASE_LOCKOUT_MS * 2 - 10_000) / 1000) });

		expect(
			computeEmergencyWipeLockout({
				attempts: EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS,
				lastAttemptAt: new Date(now.getTime() - EMERGENCY_WIPE_BASE_LOCKOUT_MS),
				now,
			}),
		).to.deep.equal({ locked: false, retryAfterSeconds: 0 });
	});

	it('picks the strictest of the per-IP and workspace-global lockouts', () => {
		expect(mostRestrictiveLockout({ locked: false, retryAfterSeconds: 0 }, { locked: true, retryAfterSeconds: 20 })).to.deep.equal({
			locked: true,
			retryAfterSeconds: 20,
		});
		expect(mostRestrictiveLockout({ locked: true, retryAfterSeconds: 20 }, { locked: true, retryAfterSeconds: 60 })).to.deep.equal({
			locked: true,
			retryAfterSeconds: 60,
		});
		expect(mostRestrictiveLockout({ locked: true, retryAfterSeconds: 60 }, { locked: true, retryAfterSeconds: 20 })).to.deep.equal({
			locked: true,
			retryAfterSeconds: 60,
		});
	});
});
