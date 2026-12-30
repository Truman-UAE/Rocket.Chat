import { api } from '@rocket.chat/core-services';
import { Logger } from '@rocket.chat/logger';
import { Messages, ReadReceipts, ReadReceiptsArchive, Rooms } from '@rocket.chat/models';

import { notifyOnRoomChangedById } from '../../notifyListener';

const logger = new Logger('DisappearingMessages');
const BATCH_SIZE = 1000;

async function removeExpiredBatch(now: Date): Promise<number> {
	const messages = await Messages.findExpiredByExpiresAt(now, {
		projection: { _id: 1, rid: 1 },
		limit: BATCH_SIZE,
		sort: { expiresAt: 1 },
	}).toArray();

	if (!messages.length) {
		return 0;
	}

	const idsByRid = new Map<string, string[]>();
	for (const { _id, rid } of messages) {
		const ids = idsByRid.get(rid) ?? [];
		ids.push(_id);
		idsByRid.set(rid, ids);
	}

	let removed = 0;
	for (const [rid, ids] of idsByRid) {
		let deletedCount: number;
		try {
			const result = await Messages.removeByIds(ids);
			deletedCount = result.deletedCount;
		} catch (err) {
			logger.error({ msg: 'Failed to delete expired messages', rid, err });
			continue;
		}

		if (!deletedCount) {
			continue;
		}

		removed += deletedCount;

		void api.broadcast('notify.deleteMessageBulk', rid, {
			rid,
			excludePinned: false,
			ignoreDiscussion: false,
			ts: { $lte: now },
			users: [],
			ids,
		});

		try {
			await ReadReceipts.removeByMessageIds(ids);
			await ReadReceiptsArchive.removeByMessageIds(ids);
		} catch (err) {
			logger.error({ msg: 'Failed to remove read receipts of expired messages', rid, err });
		}

		try {
			const lastMessage = await Messages.getLastVisibleUserMessageSentByRoomId(rid);
			await Rooms.resetLastMessageById(rid, lastMessage, -deletedCount);
		} catch (err) {
			logger.error({ msg: 'Failed to update room metadata after removing expired messages', rid, err });
		} finally {
			void notifyOnRoomChangedById(rid);
		}
	}

	return removed;
}

/** Deletes messages whose expiry has passed and returns how many were removed. */
export async function removeExpiredMessages(now = new Date()): Promise<number> {
	let removed = 0;
	for (;;) {
		const batchRemoved = await removeExpiredBatch(now);
		removed += batchRemoved;
		if (batchRemoved < BATCH_SIZE) {
			return removed;
		}
	}
}
