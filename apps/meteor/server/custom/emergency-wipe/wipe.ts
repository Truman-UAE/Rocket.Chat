import { api } from '@rocket.chat/core-services';
import type { IMessage } from '@rocket.chat/core-typings';
import { Messages, Rooms, Subscriptions, Uploads } from '@rocket.chat/models';

import { FileUpload } from '../../lib/media/file-upload';
import { notifyOnRoomChangedById, notifyOnSubscriptionChangedByRoomId } from '../../lib/notifyListener';

export type EmergencyWipeResult = {
	clearedMessages: number;
	purgedTrashMessages: number;
	deletedFiles: number;
	roomsAffected: number;
};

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

async function deleteUploadFile(fileId: string, deletedFileIds: Set<string>): Promise<number> {
	if (deletedFileIds.has(fileId)) {
		return 0;
	}

	const file = await Uploads.findOneById(fileId);
	if (!file) {
		deletedFileIds.add(fileId);
		return 0;
	}

	const derivedFiles = await Uploads.findAllByOriginalFileId(fileId, { projection: { _id: 1 } }).toArray();
	const idsToDelete = [fileId, ...derivedFiles.map(({ _id }) => _id)];
	const uploadsStore = FileUpload.getStore('Uploads');
	let deletedFiles = 0;

	for (const id of idsToDelete) {
		if (deletedFileIds.has(id)) {
			continue;
		}

		deletedFileIds.add(id);
		const existing = id === fileId ? file : await Uploads.findOneById(id);
		if (!existing) {
			continue;
		}

		await uploadsStore.deleteById(id);
		deletedFiles += 1;
	}

	return deletedFiles;
}

export async function wipeWorkspaceMessages({
	batchSize = WIPE_MESSAGE_BATCH_SIZE,
}: { batchSize?: number } = {}): Promise<EmergencyWipeResult> {
	const deletedFileIds = new Set<string>();
	const affectedRooms = new Set<string>();
	let clearedMessages = 0;
	let deletedFiles = 0;

	const deleteMessageFiles = async (message: Pick<IMessage, 'file' | 'files'>): Promise<void> => {
		for (const fileId of collectFileIds(message)) {
			deletedFiles += await deleteUploadFile(fileId, deletedFileIds);
		}
	};

	let afterId: string | null = null;
	while (true) {
		const batch = await Messages.findIdsAndRidsBatchAfterId(afterId, batchSize);
		if (!batch.length) {
			break;
		}

		afterId = batch[batch.length - 1]._id;

		for (const message of batch) {
			await deleteMessageFiles(message);
		}

		const ids = batch.map(({ _id }) => _id);
		const idsByRoom = new Map<string, string[]>();
		const visibleRoomIds = new Set<string>();
		for (const { _id, rid, _hidden } of batch) {
			affectedRooms.add(rid);
			const roomIds = idsByRoom.get(rid) ?? [];
			roomIds.push(_id);
			idsByRoom.set(rid, roomIds);

			if (_hidden !== true) {
				visibleRoomIds.add(rid);
			}
		}

		const roomsToReset = [...visibleRoomIds];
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

	for await (const trashMessage of Messages.findTrashFileRefs()) {
		await deleteMessageFiles(trashMessage);
	}

	const trashResult = await Messages.trashDeleteMany();

	return {
		clearedMessages,
		purgedTrashMessages: trashResult.deletedCount,
		deletedFiles,
		roomsAffected: affectedRooms.size,
	};
}
