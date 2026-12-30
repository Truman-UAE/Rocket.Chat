import { after, before, beforeEach, describe, it, mock } from 'node:test';

import { mockModel } from '@rocket.chat/models/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const sandbox = sinon.createSandbox();
const api = { broadcast: sandbox.stub() };
const FileUpload = { getStore: sandbox.stub() };
const notifyOnRoomChangedById = sandbox.stub();
const notifyOnSubscriptionChangedById = sandbox.stub();
const uploadsStore = { deleteById: sandbox.stub() };

const messagesModel = {
	findIdsAndRidsBatchAfterId: sandbox.stub(),
	clearContentByIds: sandbox.stub(),
	setHiddenByIds: sandbox.stub(),
	findTrashFileRefs: sandbox.stub(),
	trashDeleteMany: sandbox.stub(),
};
const roomsModel = { resetLastMessageById: sandbox.stub() };
const subscriptionsModel = { resetUnreadByRoomIds: sandbox.stub(), findByRoomId: sandbox.stub() };
const uploadsModel = { findOneById: sandbox.stub(), findAllByOriginalFileId: sandbox.stub() };

let wipeWorkspaceMessages: typeof import('./wipe').wipeWorkspaceMessages;

describe('wipeWorkspaceMessages', () => {
	before(async () => {
		mock.module('@rocket.chat/core-services', { exports: { api } });
		mock.module('../../lib/media/file-upload', { exports: { FileUpload } });
		mock.module('../../lib/notifyListener', {
			exports: { notifyOnRoomChangedById, notifyOnSubscriptionChangedById },
		});
		mockModel('Messages', messagesModel);
		mockModel('Rooms', roomsModel);
		mockModel('Subscriptions', subscriptionsModel);
		mockModel('Uploads', uploadsModel);
		({ wipeWorkspaceMessages } = await import('./wipe'));
	});

	after(() => mock.restoreAll());

	beforeEach(() => {
		sandbox.reset();
		FileUpload.getStore.returns(uploadsStore);
		uploadsStore.deleteById.resolves();
		uploadsModel.findOneById.callsFake(async (id: string) => (id.startsWith('file') ? { _id: id } : null));
		uploadsModel.findAllByOriginalFileId.returns({ toArray: async () => [] });
		messagesModel.findTrashFileRefs.returns([]);
		messagesModel.trashDeleteMany.resolves({ acknowledged: true, deletedCount: 0 });
		messagesModel.setHiddenByIds.resolves({ modifiedCount: 0 });
		roomsModel.resetLastMessageById.resolves();
		subscriptionsModel.resetUnreadByRoomIds.resolves();
		subscriptionsModel.findByRoomId.returns({
			forEach: (callback: (doc: { _id: string }) => void) => {
				callback({ _id: 'sub1' });
				return Promise.resolve();
			},
		});
	});

	it('batches message content clearing, hides messages, deletes files, purges trash and resets rooms', async () => {
		messagesModel.findIdsAndRidsBatchAfterId
			.onFirstCall()
			.resolves([
				{ _id: 'm1', rid: 'r1', file: { _id: 'file1' } },
				{ _id: 'm2', rid: 'r1' },
			])
			.onSecondCall()
			.resolves([{ _id: 'm3', rid: 'r2', files: [{ _id: 'file2' }] }])
			.onThirdCall()
			.resolves([]);
		messagesModel.clearContentByIds.onFirstCall().resolves({ modifiedCount: 2 }).onSecondCall().resolves({ modifiedCount: 1 });
		messagesModel.trashDeleteMany.resolves({ acknowledged: true, deletedCount: 3 });

		const result = await wipeWorkspaceMessages({ batchSize: 2 });

		expect(result).to.deep.equal({
			clearedMessages: 3,
			purgedTrashMessages: 3,
			deletedFiles: 2,
			roomsAffected: 2,
		});
		expect(messagesModel.findIdsAndRidsBatchAfterId.firstCall.args).to.deep.equal([null, 2]);
		expect(messagesModel.findIdsAndRidsBatchAfterId.secondCall.args).to.deep.equal(['m2', 2]);
		expect(messagesModel.clearContentByIds.firstCall.args).to.deep.equal([['m1', 'm2']]);
		expect(messagesModel.setHiddenByIds.firstCall.args).to.deep.equal([['m1', 'm2'], true]);
		expect(uploadsStore.deleteById.calledWithExactly('file1')).to.be.true;
		expect(uploadsStore.deleteById.calledWithExactly('file2')).to.be.true;
		expect(api.broadcast.calledWith('notify.deleteMessageBulk', 'r1', sinon.match({ ids: ['m1', 'm2'] }))).to.be.true;
		expect(roomsModel.resetLastMessageById.calledWithExactly('r1', null, -2)).to.be.true;
		expect(roomsModel.resetLastMessageById.calledWithExactly('r2', null, -1)).to.be.true;
		expect(subscriptionsModel.resetUnreadByRoomIds.calledOnceWithExactly(['r1', 'r2'])).to.be.true;
		expect(notifyOnRoomChangedById.calledWithExactly('r1')).to.be.true;
		expect(notifyOnSubscriptionChangedById.calledWithExactly('sub1')).to.be.true;
	});

	it('is idempotent when no message needs changes', async () => {
		messagesModel.findIdsAndRidsBatchAfterId.resolves([]);

		const result = await wipeWorkspaceMessages();

		expect(result).to.deep.equal({
			clearedMessages: 0,
			purgedTrashMessages: 0,
			deletedFiles: 0,
			roomsAffected: 0,
		});
		expect(messagesModel.clearContentByIds.called).to.be.false;
		expect(roomsModel.resetLastMessageById.called).to.be.false;
		expect(messagesModel.trashDeleteMany.calledOnce).to.be.true;
	});

	it('deletes files referenced by trashed messages before purging the trash', async () => {
		messagesModel.findIdsAndRidsBatchAfterId.resolves([]);
		messagesModel.findTrashFileRefs.returns([{ file: { _id: 'file3' }, files: [{ _id: 'file4' }] }]);
		messagesModel.trashDeleteMany.resolves({ acknowledged: true, deletedCount: 1 });

		const result = await wipeWorkspaceMessages();

		expect(result.deletedFiles).to.equal(2);
		expect(result.purgedTrashMessages).to.equal(1);
		expect(uploadsStore.deleteById.calledWithExactly('file3')).to.be.true;
		expect(uploadsStore.deleteById.calledWithExactly('file4')).to.be.true;
	});
});
