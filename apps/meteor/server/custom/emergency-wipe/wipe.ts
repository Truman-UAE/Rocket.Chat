import { api } from '@rocket.chat/core-services';
import type { IMessage } from '@rocket.chat/core-typings';
import { Messages, Rooms, Subscriptions, Uploads } from '@rocket.chat/models';
import type { EmergencyWipeResult } from '@rocket.chat/rest-typings';

import { SystemLogger } from '../../lib/logger/system';
import { FileUpload } from '../../lib/media/file-upload';
import { notifyOnRoomChangedById, notifyOnSubscriptionChangedByRoomId } from '../../lib/notifyListener';

const WIPE_MESSAGE_BATCH_SIZE = 1000;

const collectFileIds = (message: Pick<IMessage, 'file' | 'files'>): string[] => {
	const fileIds = new Set<string>();

	if (message.file?._id) {
		fileIds.add(message.file._id);
	}

	for (const file of message.files ?? []) {
		if (file?._id) {
			fileIds.add(file._id);
		}
	}

	return [...fileIds];
};

async function deleteUploadFile(fileId: string): Promise<number> {
	const derivedFiles = await Uploads.findAllByOriginalFileId(fileId, { projection: { _id: 1 } }).toArray();
	const idsToDelete = [fileId, ...derivedFiles.map(({ _id }) => _id)];
	const uploadsStore = FileUpload.getStore('Uploads');
	let deletedFiles = 0;

	for (const id of idsToDelete) {
		const existing = await Uploads.findOneById(id);
		if (!existing) {
			continue;
		}

		try {
			await uploadsStore.deleteById(id);
			deletedFiles += 1;
		} catch (err) {
			SystemLogger.error({ msg: 'Failed to delete upload file during emergency wipe', fileId: id, err });
		}
	}

	return deletedFiles;
}

const deleteUploadFiles = async (fileIds: Iterable<string>): Promise<number> => {
	const uniqueIds = [...new Set(fileIds)];
	const deleted = await Promise.all(uniqueIds.map(deleteUploadFile));
	return deleted.reduce((total, count) => total + count, 0);
};

export async function wipeWorkspaceMessages({
	batchSize = WIPE_MESSAGE_BATCH_SIZE,
}: { batchSize?: number } = {}): Promise<EmergencyWipeResult> {
	const affectedRooms = new Set<string>();
	let clearedMessages = 0;
	let deletedFiles = 0;

	let afterId: string | null = null;
	while (true) {
		const batch = await Messages.findIdsAndRidsBatchAfterId(afterId, batchSize);
		if (!batch.length) {
			break;
		}

		afterId = batch[batch.length - 1]._id;

		deletedFiles += await deleteUploadFiles(batch.flatMap(collectFileIds));

		const ids = batch.map(({ _id }) => _id);
		const idsByRoom = new Map<string, string[]>();
		for (const { _id, rid } of batch) {
			affectedRooms.add(rid);
			const roomIds = idsByRoom.get(rid) ?? [];
			roomIds.push(_id);
			idsByRoom.set(rid, roomIds);
		}

		const roomsToReset = [...idsByRoom.keys()];
		if (roomsToReset.length) {
			await Promise.all([Rooms.resetLastMessageAndMsgCountByIds(roomsToReset), Subscriptions.resetUnreadByRoomIds(roomsToReset)]);
		}

		const [clearResult] = await Promise.all([Messages.clearContentByIds(ids), Messages.setHiddenByIds(ids, true)]);
		clearedMessages += clearResult.modifiedCount ?? 0;

		for (const [rid, roomMessageIds] of idsByRoom) {
			void api.broadcast('notify.deleteMessageBulk', rid, {
				rid,
				excludePinned: false,
				ignoreDiscussion: false,
				ts: {},
				users: [],
				ids: roomMessageIds,
			});
		}

		if (roomsToReset.length) {
			void notifyOnRoomChangedById(roomsToReset);
			for (const rid of roomsToReset) {
				void notifyOnSubscriptionChangedByRoomId(rid);
			}
		}
	}

	const trashFiles = Messages.findTrashFileRefs();
	if (trashFiles) {
		const trashFileIds = new Set<string>();
		for await (const trashMessage of trashFiles) {
			for (const fileId of collectFileIds(trashMessage)) {
				trashFileIds.add(fileId);
			}
		}
		deletedFiles += await deleteUploadFiles(trashFileIds);
	}

	const trashResult = await Messages.trashDeleteMany();

	return {
		clearedMessages,
		purgedTrashMessages: trashResult.deletedCount,
		deletedFiles,
		roomsAffected: affectedRooms.size,
	};
}
