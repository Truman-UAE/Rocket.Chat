import { after, before, beforeEach, describe, it, mock } from 'node:test';

import { mockModel } from '@rocket.chat/models/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const modelsMock = {
	Messages: {
		removeByRoomId: sinon.stub(),
		getLastVisibleUserMessageSentByRoomId: sinon.stub(),
	},
	Rooms: {
		findRoomsWithDisappearingDue: sinon.stub(),
		findOneById: sinon.stub(),
		resetLastMessageById: sinon.stub(),
		decreaseMessageCountById: sinon.stub(),
		setDisappearingNextClearAtById: sinon.stub(),
	},
	ReadReceipts: { removeByMessageIds: sinon.stub() },
	ReadReceiptsArchive: { removeByMessageIds: sinon.stub() },
};

const broadcastMock = sinon.stub();
const notifyOnRoomChangedByIdMock = sinon.stub();

const cursorOf = (docs: unknown[]) => ({ toArray: async () => docs });

let clearDueRooms: typeof import('./clearDueRooms').clearDueRooms;
let nextClearAtAfter: typeof import('./clearDueRooms').nextClearAtAfter;

describe('clearDueRooms', () => {
	const messagesByRid = new Map<string, Record<string, unknown>[]>();
	const lastMessageByRid = new Map<string, string>();

	const givenDueRooms = (rooms: Record<string, unknown>[]) => {
		modelsMock.Rooms.findRoomsWithDisappearingDue.returns(cursorOf(rooms));
	};

	before(async () => {
		mock.module('@rocket.chat/core-services', { exports: { api: { broadcast: broadcastMock } } });
		mock.module('../../notifyListener', { exports: { notifyOnRoomChangedById: notifyOnRoomChangedByIdMock } });
		mockModel('Messages', modelsMock.Messages);
		mockModel('Rooms', modelsMock.Rooms);
		mockModel('ReadReceipts', modelsMock.ReadReceipts);
		mockModel('ReadReceiptsArchive', modelsMock.ReadReceiptsArchive);

		({ clearDueRooms, nextClearAtAfter } = await import('./clearDueRooms'));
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
		messagesByRid.clear();
		lastMessageByRid.clear();

		modelsMock.Rooms.findRoomsWithDisappearingDue.returns(cursorOf([]));
		modelsMock.Messages.removeByRoomId.callsFake(async (rid: string, onTrash?: (message: unknown) => void) => {
			const docs = messagesByRid.get(rid) ?? [];
			docs.forEach((doc) => onTrash?.(doc));
			return { acknowledged: true, deletedCount: docs.length };
		});
		modelsMock.Messages.getLastVisibleUserMessageSentByRoomId.resolves(null);
		modelsMock.Rooms.findOneById.callsFake(async (rid: string) => ({
			_id: rid,
			...(lastMessageByRid.has(rid) && { lastMessage: { _id: lastMessageByRid.get(rid) } }),
		}));
	});

	it('clears every message of a due room, broadcasts ids, updates bookkeeping and advances nextClearAt', async () => {
		const now = new Date('2026-01-10T00:00:00.000Z');
		const previousNextClearAt = new Date('2026-01-09T00:00:00.000Z');
		messagesByRid.set('r1', [
			{ _id: 'm1', rid: 'r1' },
			{ _id: 'm2', rid: 'r1' },
		]);
		lastMessageByRid.set('r1', 'm2');
		givenDueRooms([{ _id: 'r1', disappearing: { ttlDays: 3, nextClearAt: previousNextClearAt } }]);

		const cleared = await clearDueRooms(now);

		expect(cleared).to.equal(2);
		expect(modelsMock.Rooms.findRoomsWithDisappearingDue.firstCall.args).to.deep.equal([now, { projection: { _id: 1, disappearing: 1 } }]);
		expect(modelsMock.Messages.removeByRoomId.calledOnceWith('r1', sinon.match.func)).to.be.true;
		expect(
			broadcastMock.calledOnceWith('notify.deleteMessageBulk', 'r1', {
				rid: 'r1',
				excludePinned: false,
				ignoreDiscussion: false,
				ts: { $lte: now },
				users: [],
				ids: ['m1', 'm2'],
			}),
		).to.be.true;
		expect(modelsMock.ReadReceipts.removeByMessageIds.calledOnceWith(['m1', 'm2'])).to.be.true;
		expect(modelsMock.ReadReceiptsArchive.removeByMessageIds.calledOnceWith(['m1', 'm2'])).to.be.true;
		expect(modelsMock.Rooms.resetLastMessageById.calledOnceWithExactly('r1', null, -2)).to.be.true;
		expect(
			modelsMock.Rooms.setDisappearingNextClearAtById.calledOnceWithExactly(
				'r1',
				previousNextClearAt,
				new Date('2026-01-12T00:00:00.000Z'),
			),
		).to.be.true;
		expect(notifyOnRoomChangedByIdMock.calledOnceWith('r1')).to.be.true;
	});

	it('skips missed milestones and clears once', async () => {
		const now = new Date('2026-01-10T00:00:00.000Z');
		const previousNextClearAt = new Date('2025-12-31T00:00:00.000Z');
		messagesByRid.set('r1', [{ _id: 'm1', rid: 'r1' }]);
		lastMessageByRid.set('r1', 'm1');
		givenDueRooms([{ _id: 'r1', disappearing: { ttlDays: 3, nextClearAt: previousNextClearAt } }]);

		expect(await clearDueRooms(now)).to.equal(1);

		expect(modelsMock.Messages.removeByRoomId.calledOnce).to.be.true;
		expect(
			modelsMock.Rooms.setDisappearingNextClearAtById.calledOnceWithExactly(
				'r1',
				previousNextClearAt,
				new Date('2026-01-12T00:00:00.000Z'),
			),
		).to.be.true;
	});

	it('moves nextClearAt strictly after now when the boundary is exactly due', () => {
		const now = new Date('2026-01-10T00:00:00.000Z');

		expect(nextClearAtAfter(now, 1, now)).to.deep.equal(new Date('2026-01-11T00:00:00.000Z'));
		expect(nextClearAtAfter(new Date('2026-01-09T12:00:00.000Z'), 1, now)).to.deep.equal(new Date('2026-01-10T12:00:00.000Z'));
	});

	it('finishes the other rooms when clearing fails for one room', async () => {
		const now = new Date('2026-01-10T00:00:00.000Z');
		const previousNextClearAt = new Date('2026-01-09T00:00:00.000Z');
		messagesByRid.set('r2', [{ _id: 'm2', rid: 'r2' }]);
		lastMessageByRid.set('r2', 'm2');
		modelsMock.Messages.removeByRoomId.withArgs('r1').rejects(new Error('delete failed'));
		givenDueRooms([
			{ _id: 'r1', disappearing: { ttlDays: 1, nextClearAt: previousNextClearAt } },
			{ _id: 'r2', disappearing: { ttlDays: 1, nextClearAt: previousNextClearAt } },
		]);

		expect(await clearDueRooms(now)).to.equal(1);

		expect(modelsMock.Messages.removeByRoomId.getCalls().map((call) => call.args[0])).to.deep.equal(['r1', 'r2']);
		expect(broadcastMock.getCalls().map((call) => [call.args[1], call.args[2].ids])).to.deep.equal([['r2', ['m2']]]);
		expect(modelsMock.Rooms.setDisappearingNextClearAtById.getCalls().map((call) => call.args[0])).to.deep.equal(['r2']);
		expect(notifyOnRoomChangedByIdMock.getCalls().map((call) => call.args[0])).to.deep.equal(['r2']);
	});

	it('still advances an empty due room without broadcasting', async () => {
		const now = new Date('2026-01-10T00:00:00.000Z');
		const previousNextClearAt = new Date('2026-01-09T00:00:00.000Z');
		givenDueRooms([{ _id: 'r1', disappearing: { ttlDays: 1, nextClearAt: previousNextClearAt } }]);

		expect(await clearDueRooms(now)).to.equal(0);

		expect(modelsMock.Messages.removeByRoomId.calledOnce).to.be.true;
		expect(broadcastMock.called).to.be.false;
		expect(modelsMock.ReadReceipts.removeByMessageIds.called).to.be.false;
		expect(
			modelsMock.Rooms.setDisappearingNextClearAtById.calledOnceWithExactly(
				'r1',
				previousNextClearAt,
				new Date('2026-01-11T00:00:00.000Z'),
			),
		).to.be.true;
		expect(notifyOnRoomChangedByIdMock.calledOnceWith('r1')).to.be.true;
	});

	it('decrements room msgs only for messages counted by the room counter', async () => {
		const now = new Date('2026-01-10T00:00:00.000Z');
		messagesByRid.set('r1', [
			{ _id: 'm1', rid: 'r1', _hidden: true },
			{ _id: 'm2', rid: 'r1', t: 'rm', editedAt: new Date(), editedBy: { _id: 'u1' } },
			{ _id: 'm3', rid: 'r1' },
		]);
		lastMessageByRid.set('r1', 'm3');
		givenDueRooms([{ _id: 'r1', disappearing: { ttlDays: 1, nextClearAt: new Date('2026-01-09T00:00:00.000Z') } }]);

		expect(await clearDueRooms(now)).to.equal(3);

		expect(broadcastMock.calledOnceWith('notify.deleteMessageBulk', 'r1', sinon.match({ ids: ['m1', 'm2', 'm3'] }))).to.be.true;
		expect(modelsMock.Rooms.resetLastMessageById.calledOnceWithExactly('r1', null, -1)).to.be.true;
	});

	it('only resets lastMessage when it is among the deleted messages', async () => {
		const now = new Date('2026-01-10T00:00:00.000Z');
		messagesByRid.set('r1', [{ _id: 'm1', rid: 'r1' }]);
		messagesByRid.set('r2', [{ _id: 'm2', rid: 'r2' }]);
		lastMessageByRid.set('r1', 'other-message').set('r2', 'm2');
		givenDueRooms([
			{ _id: 'r1', disappearing: { ttlDays: 1, nextClearAt: new Date('2026-01-09T00:00:00.000Z') } },
			{ _id: 'r2', disappearing: { ttlDays: 1, nextClearAt: new Date('2026-01-09T00:00:00.000Z') } },
		]);

		expect(await clearDueRooms(now)).to.equal(2);

		expect(modelsMock.Rooms.decreaseMessageCountById.calledOnceWithExactly('r1', 1)).to.be.true;
		expect(modelsMock.Rooms.resetLastMessageById.calledOnceWithExactly('r2', null, -1)).to.be.true;
	});

	it('advances nextClearAt when read receipt cleanup fails', async () => {
		const now = new Date('2026-01-10T00:00:00.000Z');
		const previousNextClearAt = new Date('2026-01-09T00:00:00.000Z');
		messagesByRid.set('r1', [{ _id: 'm1', rid: 'r1' }]);
		lastMessageByRid.set('r1', 'm1');
		modelsMock.ReadReceipts.removeByMessageIds.rejects(new Error('read receipts failed'));
		givenDueRooms([{ _id: 'r1', disappearing: { ttlDays: 1, nextClearAt: previousNextClearAt } }]);

		expect(await clearDueRooms(now)).to.equal(1);

		expect(modelsMock.Rooms.setDisappearingNextClearAtById.calledOnce).to.be.true;
		expect(notifyOnRoomChangedByIdMock.calledOnceWith('r1')).to.be.true;
	});

	it('does nothing when no room is due', async () => {
		expect(await clearDueRooms()).to.equal(0);
		expect(modelsMock.Messages.removeByRoomId.called).to.be.false;
		expect(broadcastMock.called).to.be.false;
		expect(modelsMock.Rooms.setDisappearingNextClearAtById.called).to.be.false;
	});
});
