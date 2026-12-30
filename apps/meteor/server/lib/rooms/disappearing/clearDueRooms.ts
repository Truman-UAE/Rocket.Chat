import { api } from '@rocket.chat/core-services';
import type { IMessage, IRoom } from '@rocket.chat/core-typings';
import { Logger } from '@rocket.chat/logger';
import { Messages, ReadReceipts, ReadReceiptsArchive, Rooms } from '@rocket.chat/models';

import { notifyOnRoomChangedById } from '../../notifyListener';

const logger = new Logger('DisappearingMessages');
const DAY_MS = 24 * 60 * 60 * 1000;

const countsTowardsMsgs = (message: { _hidden?: boolean; t?: string }): boolean =>
	message._hidden !== true && !('editedAt' in message && 'editedBy' in message && message.t === 'rm');

export function nextClearAtAfter(previous: Date, ttlDays: number, now: Date): Date {
	const period = ttlDays * DAY_MS;
	const steps = Math.floor((now.getTime() - previous.getTime()) / period) + 1;
	return new Date(previous.getTime() + steps * period);
}

async function clearRoomMessages(rid: IRoom['_id'], now: Date): Promise<number> {
	const deletedMessages: IMessage[] = [];
	const { deletedCount } = await Messages.removeByRoomId(rid, (message) => deletedMessages.push(message));

	if (!deletedCount) {
		return 0;
	}

	const ids = deletedMessages.map(({ _id }) => _id);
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
		logger.error({ msg: 'Failed to remove read receipts of cleared messages', rid, err });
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
		logger.error({ msg: 'Failed to update room metadata after clearing messages', rid, err });
	}

	return deletedCount;
}

async function clearDueRoom(room: Pick<IRoom, '_id' | 'disappearing'>, now: Date): Promise<number> {
	const ttlDays = room.disappearing?.ttlDays;
	const nextClearAt = room.disappearing?.nextClearAt;
	if (!ttlDays || ttlDays <= 0 || !nextClearAt) {
		return 0;
	}

	const cleared = await clearRoomMessages(room._id, now);
	const previousNextClearAt = new Date(nextClearAt);
	await Rooms.setDisappearingNextClearAtById(room._id, previousNextClearAt, nextClearAtAfter(previousNextClearAt, ttlDays, now));
	void notifyOnRoomChangedById(room._id);

	return cleared;
}

/** Clears every message in rooms whose next clear time has passed and reschedules them. */
export async function clearDueRooms(now = new Date()): Promise<number> {
	const rooms = await Rooms.findRoomsWithDisappearingDue(now, {
		projection: { _id: 1, disappearing: 1 },
	}).toArray();

	let cleared = 0;
	for (const room of rooms) {
		try {
			cleared += await clearDueRoom(room, now);
		} catch (err) {
			logger.error({ msg: 'Failed to clear room with disappearing messages', rid: room._id, err });
		}
	}

	return cleared;
}
