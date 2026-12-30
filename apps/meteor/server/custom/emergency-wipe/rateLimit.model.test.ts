import { after, before, beforeEach, describe, it, mock } from 'node:test';

import { mockModel } from '@rocket.chat/models/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const sandbox = sinon.createSandbox();
const serverEventsModel = {
	findLastEventByType: sandbox.stub(),
	countEventsByTypeAndIpSince: sandbox.stub(),
	findLastEventByTypeAndIp: sandbox.stub(),
	countEventsByTypeSince: sandbox.stub(),
	findOldestEventByTypeSince: sandbox.stub(),
	createAuditServerEvent: sandbox.stub(),
	removeById: sandbox.stub(),
};

let rateLimit: typeof import('./rateLimit');

describe('emergency wipe lockout persistence', () => {
	before(async () => {
		mockModel('ServerEvents', serverEventsModel);
		rateLimit = await import('./rateLimit');
	});

	after(() => mock.restoreAll());

	beforeEach(() => {
		sandbox.reset();
		serverEventsModel.findLastEventByType.resolves(null);
		serverEventsModel.countEventsByTypeAndIpSince.resolves(0);
		serverEventsModel.findLastEventByTypeAndIp.resolves(null);
		serverEventsModel.countEventsByTypeSince.resolves(0);
		serverEventsModel.findOldestEventByTypeSince.resolves(null);
	});

	it('allows up to 20 attempts in a rolling minute and rejects the 21st', async () => {
		const now = new Date('2026-12-30T10:00:00.000Z');
		const windowStart = new Date(now.getTime() - rateLimit.EMERGENCY_WIPE_VERIFICATION_WINDOW_MS);

		serverEventsModel.countEventsByTypeSince.resolves(rateLimit.EMERGENCY_WIPE_MAX_VERIFICATIONS_PER_WINDOW);
		expect(await rateLimit.hasEmergencyWipeVerificationBudget(now)).to.be.true;

		serverEventsModel.countEventsByTypeSince.resolves(rateLimit.EMERGENCY_WIPE_MAX_VERIFICATIONS_PER_WINDOW + 1);
		expect(await rateLimit.hasEmergencyWipeVerificationBudget(now)).to.be.false;
		sinon.assert.calledWith(serverEventsModel.countEventsByTypeSince, 'emergency-wipe.attempt', windowStart);
	});

	it('derives Retry-After from the oldest attempt still in the window', async () => {
		const now = new Date('2026-12-30T10:00:00.000Z');
		const oldestAttempt = new Date(now.getTime() - 20_000);
		serverEventsModel.findOldestEventByTypeSince.resolves({ ts: oldestAttempt });

		expect(await rateLimit.getEmergencyWipeVerificationRetryAfter(now)).to.equal(40);
		serverEventsModel.findOldestEventByTypeSince.resolves(null);
		expect(await rateLimit.getEmergencyWipeVerificationRetryAfter(now)).to.equal(1);
	});

	it('counts attempt events for lockout and resets since the last successful wipe', async () => {
		const now = new Date('2026-12-30T10:00:00.000Z');
		const lastSuccess = new Date(now.getTime() - 5_000);
		const lastAttempt = new Date(now.getTime() - 1_000);
		serverEventsModel.findLastEventByType
			.withArgs('emergency-wipe.performed')
			.resolves({ ts: lastSuccess })
			.withArgs('emergency-wipe.attempt')
			.resolves({ ts: lastAttempt });
		serverEventsModel.countEventsByTypeAndIpSince.resolves(rateLimit.EMERGENCY_WIPE_MAX_FAILED_ATTEMPTS);
		serverEventsModel.findLastEventByTypeAndIp.resolves({ ts: lastAttempt });
		serverEventsModel.countEventsByTypeSince.resolves(1);

		const lockout = await rateLimit.getEmergencyWipeLockout('203.0.113.7', now);

		expect(lockout.locked).to.be.true;
		sinon.assert.calledWith(serverEventsModel.countEventsByTypeAndIpSince, 'emergency-wipe.attempt', '203.0.113.7', lastSuccess);
		sinon.assert.calledWith(serverEventsModel.findLastEventByTypeAndIp, 'emergency-wipe.attempt', '203.0.113.7');
		sinon.assert.calledWith(serverEventsModel.countEventsByTypeSince, 'emergency-wipe.attempt', lastSuccess);
	});
});
