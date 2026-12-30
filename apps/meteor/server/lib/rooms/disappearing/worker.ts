import { Logger } from '@rocket.chat/logger';

import { settings } from '../../../settings';
import { removeExpiredMessages } from './removeExpiredMessages';

const logger = new Logger('DisappearingMessages');

const SETTING_ID = 'Custom_DisappearingMessages_Enabled';
const INTERVAL_MS = Number(process.env.DISAPPEARING_MESSAGES_INTERVAL_MS) || (process.env.TEST_MODE === 'true' ? 2000 : 60_000);

let timer: NodeJS.Timeout | undefined;
let running = false;

async function run(): Promise<void> {
	if (running) {
		return;
	}

	running = true;
	try {
		await removeExpiredMessages();
	} catch (err) {
		logger.error({ msg: 'Failed to remove expired messages', err });
	} finally {
		running = false;
	}
}

function start(): void {
	if (timer) {
		return;
	}
	timer = setInterval(run, INTERVAL_MS);
	timer.unref();
}

function stop(): void {
	if (!timer) {
		return;
	}
	clearInterval(timer);
	timer = undefined;
}

settings.watch<boolean>(SETTING_ID, (enabled) => {
	if (enabled === false) {
		stop();
	} else {
		start();
	}
});
