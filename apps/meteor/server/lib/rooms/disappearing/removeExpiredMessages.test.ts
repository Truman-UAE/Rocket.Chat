import { after, before, beforeEach, describe, it, mock } from 'node:test';

import { mockModel } from '@rocket.chat/models/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const modelsMock = {
	Messages: {
		findExpiredByExpiresAt: sinon.stub(),
		removeByIds: sinon.stub(),
		getLastVisibleUserMessageSentByRoomId: sinon.stub(),
	},
	Rooms: {
		findOneById: sinon.stub(),
		resetLastMessageById: sinon.stub(),
		decreaseMessageCountById: sinon.stub(),
	},
	ReadReceipts: { removeByMessageIds: sinon.stub() },
	ReadReceiptsArchive: { removeByMessageIds: sinon.stub() },
};

const broadcastMock = sinon.stub();
const notifyOnRoomChangedByIdMock = sinon.stub();

const cursorOf = (docs: unknown[]) => ({ toArray: async () => docs });

let removeExpiredMessages: typeof import('./removeExpiredMessages').removeExpiredMessages;

describe('removeExpiredMessages', () => {
	const expiredDocs = new Map<string, Record<string, unknown>>();
	const lastMessageByRid = new Map<string, string>();

	const givenExpired = (docs: Record<string, unknown>[]) => {
		docs.forEach((doc) => expiredDocs.set(doc._id as string, doc));
		modelsMock.Messages.findExpiredByExpiresAt.returns(cursorOf(docs));
	};

	before(async () => {
		mock.module('@rocket.chat/core-services', { exports: { api: { broadcast: broadcastMock } } });
		mock.module('../../notifyListener', { exports: { notifyOnRoomChangedById: notifyOnRoomChangedByIdMock } });
		mockModel('Messages', modelsMock.Messages);
		mockModel('Rooms', modelsMock.Rooms);
		mockModel('ReadReceipts', modelsMock.ReadReceipts);
		mockModel('ReadReceiptsArchive', modelsMock.ReadReceiptsArchive);

		({ removeExpiredMessages } = await import('./removeExpiredMessages'));
	});

	after(() => mock.restoreAll());

	beforeEach(() => {
		[
			...Object.values(modelsMock.Messages),
			...Object.values(modelsMock.Rooms),
			...Object.values(modelsMock.ReadReceipts),
			...Object.values(modelsMock.ReadReceiptsArchive),
			broadcastMock,
			notifyOnRoomChangedByIdMock,
		].forEach((stub) => stub.reset());
		expiredDocs.clear();
		lastMessageByRid.clear();

		modelsMock.Messages.findExpiredByExpiresAt.returns(cursorOf([]));
		modelsMock.Messages.removeByIds.callsFake(async (ids: string[], onTrash?: (message: unknown) => void) => {
			ids.forEach((id) => onTrash?.(expiredDocs.get(id) ?? { _id: id }));
			return { acknowledged: true, deletedCount: ids.length };
		});
		modelsMock.Messages.getLastVisibleUserMessageSentByRoomId.resolves(null);
		modelsMock.Rooms.findOneById.callsFake(async (rid: string) => ({
			_id: rid,
			...(lastMessageByRid.has(rid) && { lastMessage: { _id: lastMessageByRid.get(rid) } }),
		}));
	});

	it('deletes expired messages per room, broadcasts ids and updates room bookkeeping', async () => {
		const now = new Date('2026-01-01T00:00:00.000Z');
		givenExpired([
			{ _id: 'm1', rid: 'r1' },
			{ _id: 'm2', rid: 'r1' },
			{ _id: 'm3', rid: 'r2' },
		]);
		lastMessageByRid.set('r1', 'm1').set('r2', 'm3');

		const removed = await removeExpiredMessages(now);

		expect(removed).to.equal(3);
		expect(modelsMock.Messages.findExpiredByExpiresAt.firstCall.args).to.deep.equal([
			now,
			{ projection: { _id: 1, rid: 1 }, limit: 1000, sort: { expiresAt: 1 } },
		]);
		expect(modelsMock.Messages.removeByIds.getCalls().map((call) => call.args[0])).to.deep.equal([['m1', 'm2'], ['m3']]);
		expect(broadcastMock.getCalls().map((call) => [call.args[1], call.args[2].ids])).to.deep.equal([
			['r1', ['m1', 'm2']],
			['r2', ['m3']],
		]);
		expect(modelsMock.ReadReceipts.removeByMessageIds.getCalls().map((call) => call.args[0])).to.deep.equal([['m1', 'm2'], ['m3']]);
		expect(modelsMock.ReadReceiptsArchive.removeByMessageIds.getCalls().map((call) => call.args[0])).to.deep.equal([['m1', 'm2'], ['m3']]);
		expect(modelsMock.Rooms.resetLastMessageById.getCalls().map((call) => [call.args[0], call.args[2]])).to.deep.equal([
			['r1', -2],
			['r2', -1],
		]);
		expect(notifyOnRoomChangedByIdMock.getCalls().map((call) => call.args[0])).to.deep.equal(['r1', 'r2']);
	});

	it('finishes the other rooms when cleanup fails for one room', async () => {
		const now = new Date('2026-01-01T00:00:00.000Z');
		givenExpired([
			{ _id: 'm1', rid: 'r1' },
			{ _id: 'm2', rid: 'r2' },
		]);
		lastMessageByRid.set('r1', 'm1').set('r2', 'm2');
		modelsMock.ReadReceipts.removeByMessageIds.withArgs(['m1']).rejects(new Error('read receipts failed'));

		const removed = await removeExpiredMessages(now);

		expect(removed).to.equal(2);
		expect(modelsMock.Messages.removeByIds.getCalls().map((call) => call.args[0])).to.deep.equal([['m1'], ['m2']]);
		expect(broadcastMock.getCalls().map((call) => [call.args[1], call.args[2].ids])).to.deep.equal([
			['r1', ['m1']],
			['r2', ['m2']],
		]);
		expect(modelsMock.Rooms.resetLastMessageById.getCalls().map((call) => [call.args[0], call.args[2]])).to.deep.equal([
			['r1', -1],
			['r2', -1],
		]);
		expect(notifyOnRoomChangedByIdMock.getCalls().map((call) => call.args[0])).to.deep.equal(['r1', 'r2']);
	});

	it('decrements room msgs only for messages counted by the room counter', async () => {
		const now = new Date('2026-01-01T00:00:00.000Z');
		givenExpired([
			{ _id: 'm1', rid: 'r1', _hidden: true },
			{ _id: 'm2', rid: 'r1', t: 'rm', editedAt: new Date(), editedBy: { _id: 'u1' } },
			{ _id: 'm3', rid: 'r1' },
		]);
		lastMessageByRid.set('r1', 'm3');

		expect(await removeExpiredMessages(now)).to.equal(3);

		expect(modelsMock.Messages.removeByIds.calledOnceWith(['m1', 'm2', 'm3'], sinon.match.func)).to.be.true;
		expect(broadcastMock.calledOnceWith('notify.deleteMessageBulk', 'r1', sinon.match({ ids: ['m1', 'm2', 'm3'] }))).to.be.true;
		expect(modelsMock.Rooms.resetLastMessageById.calledOnceWithExactly('r1', null, -1)).to.be.true;
	});

	it('only resets lastMessage when it is among the deleted messages', async () => {
		const now = new Date('2026-01-01T00:00:00.000Z');
		givenExpired([
			{ _id: 'm1', rid: 'r1' },
			{ _id: 'm2', rid: 'r2' },
		]);
		lastMessageByRid.set('r1', 'other-message').set('r2', 'm2');

		expect(await removeExpiredMessages(now)).to.equal(2);

		expect(modelsMock.Rooms.decreaseMessageCountById.calledOnceWithExactly('r1', 1)).to.be.true;
		expect(modelsMock.Rooms.resetLastMessageById.calledOnceWithExactly('r2', null, -1)).to.be.true;
	});

	it('does nothing when no message has expired', async () => {
		expect(await removeExpiredMessages()).to.equal(0);
		expect(modelsMock.Messages.removeByIds.called).to.be.false;
		expect(broadcastMock.called).to.be.false;
	});
});
