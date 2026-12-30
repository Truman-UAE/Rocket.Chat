export class IdleTracker {
	private lastActivityAt: number;

	constructor(now: number) {
		this.lastActivityAt = now;
	}

	recordActivity(now: number): void {
		if (now > this.lastActivityAt) {
			this.lastActivityAt = now;
		}
	}

	syncActivity(at: number): void {
		if (Number.isFinite(at) && at > this.lastActivityAt) {
			this.lastActivityAt = at;
		}
	}

	isLockDue(timeoutMs: number, now: number): boolean {
		return now - this.lastActivityAt >= timeoutMs;
	}

	remainingMs(timeoutMs: number, now: number): number {
		return Math.max(0, timeoutMs - (now - this.lastActivityAt));
	}
}
