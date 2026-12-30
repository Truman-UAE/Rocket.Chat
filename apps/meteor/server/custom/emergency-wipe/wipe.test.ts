import { after, before, beforeEach, describe, it, mock } from 'node:test';

import { mockModel } from '@rocket.chat/models/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const sandbox = sinon.createSandbox();
const api = { broadcast: sandbox.stub() };
const FileUpload = { getStore: sandbox.stub() };
const notifyOnRoomChangedById = sandbox.stub();
const notifyOnSubscriptionChangedByRoomId = sandbox.stub();
const uploadsStore = { deleteById: sandbox.stub() };

const messagesModel = {
	findIdsAndRidsBatchAfterId: sandbox.stub(),
	clearContentByIds: sandbox.stub(),
	setHiddenByIds: sandbox.stub(),
	findTrashFileRefs: sandbox.stub(),
	trashDeleteMany: sandbox.stub(),
};
const roomsModel = { resetLastMessageAndMsgCountByIds: sandbox.stub() };
const subscriptionsModel = { resetUnreadByRoomIds: sandbox.stub() };
const uploadsModel = { findOneById: sandbox.stub(), findAllByOriginalFileId: sandbox.stub() };

let wipeWorkspaceMessages: typeof import('./wipe').wipeWorkspaceMessages;

describe('wipeWorkspaceMessages', () => {
	before(async () => {
		mock.module('@rocket.chat/core-services', { exports: { api } });
		mock.module('../../lib/media/file-upload', { exports: { FileUpload } });
		mock.module('../../lib/notifyListener', {
			exports: { notifyOnRoomChangedById, notifyOnSubscriptionChangedByRoomId },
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
		messagesModel.clearContentByIds.resolves({ modifiedCount: 0 });
		roomsModel.resetLastMessageAndMsgCountByIds.resolves();
		subscriptionsModel.resetUnreadByRoomIds.resolves();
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
		expect(roomsModel.resetLastMessageAndMsgCountByIds.firstCall.args).to.deep.equal([['r1']]);
		expect(roomsModel.resetLastMessageAndMsgCountByIds.secondCall.args).to.deep.equal([['r2']]);
		expect(subscriptionsModel.resetUnreadByRoomIds.firstCall.args).to.deep.equal([['r1']]);
		expect(subscriptionsModel.resetUnreadByRoomIds.secondCall.args).to.deep.equal([['r2']]);
		expect(notifyOnRoomChangedById.firstCall.args).to.deep.equal([['r1']]);
		expect(notifyOnRoomChangedById.secondCall.args).to.deep.equal([['r2']]);
		expect(notifyOnSubscriptionChangedByRoomId.calledWithExactly('r1')).to.be.true;
		expect(notifyOnSubscriptionChangedByRoomId.calledWithExactly('r2')).to.be.true;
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
		expect(roomsModel.resetLastMessageAndMsgCountByIds.called).to.be.false;
		expect(messagesModel.trashDeleteMany.calledOnce).to.be.true;
	});

	it('resets room counters before hiding so a failure after the batch keeps the reset', async () => {
		messagesModel.findIdsAndRidsBatchAfterId
			.onFirstCall()
			.resolves([{ _id: 'm1', rid: 'r1' }])
			.onSecondCall()
			.resolves([]);
		messagesModel.clearContentByIds.onFirstCall().resolves({ modifiedCount: 1 });
		messagesModel.trashDeleteMany.rejects(new Error('trash failed'));

		await expect(wipeWorkspaceMessages()).to.be.rejectedWith('trash failed');

		sinon.assert.calledOnceWithExactly(roomsModel.resetLastMessageAndMsgCountByIds, ['r1']);
		sinon.assert.calledOnceWithExactly(subscriptionsModel.resetUnreadByRoomIds, ['r1']);
		sinon.assert.calledOnceWithExactly(messagesModel.setHiddenByIds, ['m1'], true);
		sinon.assert.callOrder(roomsModel.resetLastMessageAndMsgCountByIds, messagesModel.setHiddenByIds);

		messagesModel.trashDeleteMany.resolves({ acknowledged: true, deletedCount: 0 });
		messagesModel.findIdsAndRidsBatchAfterId.resolves([]);

		const retryResult = await wipeWorkspaceMessages();

		expect(retryResult.clearedMessages).to.equal(0);
		sinon.assert.calledOnce(roomsModel.resetLastMessageAndMsgCountByIds);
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

	it('resets room counters when the wiped messages were already hidden', async () => {
		messagesModel.findIdsAndRidsBatchAfterId
			.onFirstCall()
			.resolves([{ _id: 'm1', rid: 'r1', _hidden: true }])
			.onSecondCall()
			.resolves([]);
		messagesModel.clearContentByIds.resolves({ modifiedCount: 1 });

		const result = await wipeWorkspaceMessages();

		expect(result.clearedMessages).to.equal(1);
		expect(result.roomsAffected).to.equal(1);
		sinon.assert.calledOnceWithExactly(roomsModel.resetLastMessageAndMsgCountByIds, ['r1']);
		sinon.assert.calledOnceWithExactly(subscriptionsModel.resetUnreadByRoomIds, ['r1']);
	});

	it('deletes derived uploads even when the parent upload row is already gone', async () => {
		messagesModel.findIdsAndRidsBatchAfterId.resolves([]);
		messagesModel.findTrashFileRefs.returns([{ file: { _id: 'file1' } }]);
		uploadsModel.findAllByOriginalFileId.withArgs('file1').returns({ toArray: async () => [{ _id: 'thumb1' }] });
		uploadsModel.findOneById.callsFake(async (id: string) => (id === 'thumb1' ? { _id: id } : null));

		const result = await wipeWorkspaceMessages();

		expect(result.deletedFiles).to.equal(1);
		expect(uploadsStore.deleteById.calledWithExactly('thumb1')).to.be.true;
		expect(uploadsStore.deleteById.calledWithExactly('file1')).to.be.false;
	});

	it('deletes an original upload and its sibling thumbnail once', async () => {
		messagesModel.findIdsAndRidsBatchAfterId
			.onFirstCall()
			.resolves([{ _id: 'm1', rid: 'r1', files: [{ _id: 'file1' }, { _id: 'thumb1' }] }]);
		messagesModel.findIdsAndRidsBatchAfterId.onSecondCall().resolves([]);
		messagesModel.clearContentByIds.resolves({ modifiedCount: 1 });
		uploadsModel.findAllByOriginalFileId.withArgs('file1').returns({ toArray: async () => [{ _id: 'thumb1' }] });
		uploadsModel.findOneById.callsFake(async (id: string) => (id === 'file1' || id === 'thumb1' ? { _id: id } : null));

		const result = await wipeWorkspaceMessages();

		expect(result.deletedFiles).to.equal(2);
		expect(uploadsStore.deleteById.calledWithExactly('file1')).to.be.true;
		expect(uploadsStore.deleteById.calledWithExactly('thumb1')).to.be.true;
		sinon.assert.calledWithExactly(uploadsStore.deleteById, 'file1');
		sinon.assert.calledWithExactly(uploadsStore.deleteById, 'thumb1');
		sinon.assert.calledTwice(uploadsStore.deleteById);
	});

	it('continues clearing and hiding when an upload deletion fails', async () => {
		messagesModel.findIdsAndRidsBatchAfterId
			.onFirstCall()
			.resolves([
				{ _id: 'm1', rid: 'r1', file: { _id: 'file1' } },
				{ _id: 'm2', rid: 'r1', file: { _id: 'file2' } },
			])
			.onSecondCall()
			.resolves([]);
		messagesModel.clearContentByIds.resolves({ modifiedCount: 2 });
		uploadsStore.deleteById.callsFake(async (id: string) => {
			if (id === 'file1') {
				throw new Error('storage failure');
			}
		});

		const result = await wipeWorkspaceMessages();

		expect(result.clearedMessages).to.equal(2);
		expect(result.deletedFiles).to.equal(1);
		sinon.assert.calledOnceWithExactly(messagesModel.setHiddenByIds, ['m1', 'm2'], true);
		sinon.assert.calledOnceWithExactly(roomsModel.resetLastMessageAndMsgCountByIds, ['r1']);
	});
});
