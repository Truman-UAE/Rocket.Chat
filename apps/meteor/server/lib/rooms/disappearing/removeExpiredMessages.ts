import { api } from '@rocket.chat/core-services';
import type { IMessage } from '@rocket.chat/core-typings';
import { Logger } from '@rocket.chat/logger';
import { Messages, ReadReceipts, ReadReceiptsArchive, Rooms } from '@rocket.chat/models';

import { notifyOnRoomChangedById } from '../../notifyListener';

const logger = new Logger('DisappearingMessages');
const BATCH_SIZE = 1000;

const countsTowardsMsgs = (message: { _hidden?: boolean; t?: string }): boolean =>
	message._hidden !== true && !('editedAt' in message && 'editedBy' in message && message.t === 'rm');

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

	const removedCounts = await Promise.all(
		[...idsByRid].map(async ([rid, ids]): Promise<number> => {
			const deletedMessages: IMessage[] = [];
			let deletedCount: number;
			try {
				const result = await Messages.removeByIds(ids, (message) => deletedMessages.push(message));
				deletedCount = result.deletedCount;
			} catch (err) {
				logger.error({ msg: 'Failed to delete expired messages', rid, err });
				return 0;
			}

			if (!deletedCount) {
				return 0;
			}

			const counted = deletedMessages.filter(countsTowardsMsgs).length;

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
				const room = await Rooms.findOneById(rid, { projection: { lastMessage: 1 } });
				if (room?.lastMessage && ids.includes(room.lastMessage._id)) {
					const lastMessage = await Messages.getLastVisibleUserMessageSentByRoomId(rid);
					await Rooms.resetLastMessageById(rid, lastMessage, -counted);
				} else if (counted > 0) {
					await Rooms.decreaseMessageCountById(rid, counted);
				}
			} catch (err) {
				logger.error({ msg: 'Failed to update room metadata after removing expired messages', rid, err });
			} finally {
				void notifyOnRoomChangedById(rid);
			}

			return deletedCount;
		}),
	);

	return removedCounts.reduce((total, count) => total + count, 0);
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
