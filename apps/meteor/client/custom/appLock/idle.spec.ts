import { IdleTracker } from './idle';

const TIMEOUT_MS = 60_000;

describe('IdleTracker', () => {
	it('is not due before the timeout and due at it', () => {
		const tracker = new IdleTracker(1000);

		expect(tracker.isLockDue(TIMEOUT_MS, 1000 + TIMEOUT_MS - 1)).toBe(false);
		expect(tracker.isLockDue(TIMEOUT_MS, 1000 + TIMEOUT_MS)).toBe(true);
	});

	it('resets the countdown when the user is active', () => {
		const tracker = new IdleTracker(1000);
		tracker.recordActivity(60_000);

		expect(tracker.isLockDue(TIMEOUT_MS, 60_000 + TIMEOUT_MS - 1)).toBe(false);
		expect(tracker.isLockDue(TIMEOUT_MS, 60_000 + TIMEOUT_MS)).toBe(true);
	});

	it('never returns a negative remaining time', () => {
		const tracker = new IdleTracker(0);

		expect(tracker.remainingMs(TIMEOUT_MS, TIMEOUT_MS * 2)).toBe(0);
		expect(tracker.remainingMs(TIMEOUT_MS, 10_000)).toBe(50_000);
	});

	it('only moves the last activity time forward when syncing from another tab', () => {
		const tracker = new IdleTracker(1000);

		tracker.syncActivity(500);
		expect(tracker.isLockDue(TIMEOUT_MS, 1000 + TIMEOUT_MS)).toBe(true);

		tracker.syncActivity(2000);
		expect(tracker.isLockDue(TIMEOUT_MS, 2000 + TIMEOUT_MS - 1)).toBe(false);
	});
});
