import { api } from '@rocket.chat/core-services';
import { Logger } from '@rocket.chat/logger';
import { Messages, ReadReceipts, ReadReceiptsArchive, Rooms } from '@rocket.chat/models';

import { notifyOnRoomChangedById } from '../../notifyListener';

const logger = new Logger('DisappearingMessages');
const BATCH_SIZE = 1000;

async function removeExpiredBatch(now: Date): Promise<number> {
	const messages = await Messages.findExpiredByExpiresAt(now, {
		projection: { _id: 1, rid: 1, _hidden: 1, t: 1, editedAt: 1, editedBy: 1 },
		limit: BATCH_SIZE,
		sort: { expiresAt: 1 },
	}).toArray();

	if (!messages.length) {
		return 0;
	}

	const rooms = new Map<string, { ids: string[]; counted: number }>();
	for (const message of messages) {
		const entry = rooms.get(message.rid) ?? { ids: [], counted: 0 };
		entry.ids.push(message._id);
		if (message._hidden !== true && !('editedAt' in message && 'editedBy' in message && message.t === 'rm')) {
			entry.counted += 1;
		}
		rooms.set(message.rid, entry);
	}

	let removed = 0;
	for (const [rid, { ids, counted }] of rooms) {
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
			if (counted > 0) {
				const lastMessage = await Messages.getLastVisibleUserMessageSentByRoomId(rid);
				await Rooms.resetLastMessageById(rid, lastMessage, -counted);
			}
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
