import { after, before, beforeEach, describe, it, mock } from 'node:test';

import { RoomsRaw } from '@rocket.chat/models';
import { mockModel } from '@rocket.chat/models/testing';
import { expect } from 'chai';
import type { Db } from 'mongodb';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import sinon from 'sinon';

const DAY_MS = 24 * 60 * 60 * 1000;

type TestRoom = {
	_id: string;
	t?: string;
	disappearing?: { ttlDays?: number; nextClearAt?: Date };
};

type RegisteredMigration = { up: () => Promise<void> | void };

const loggerInfo = sinon.stub();
const addMigration = sinon.stub<[RegisteredMigration]>();

describe('v354 migration: backfill disappearing.nextClearAt', () => {
	let mongo: MongoMemoryServer;
	let client: MongoClient;
	let db: Db;
	let up: () => Promise<void>;

	const rooms = () => db.collection<TestRoom>('rocketchat_room');

	before(async () => {
		mongo = await MongoMemoryServer.create();
		client = await MongoClient.connect(mongo.getUri());
		db = client.db('migrations_v354_test');

		const model = new RoomsRaw(db);
		await model.createIndexes();
		mockModel('Rooms', model);
		mock.module('@rocket.chat/logger', {
			exports: {
				Logger: class {
					info = loggerInfo;
				},
			},
		});
		mock.module('../../lib/migrations', { exports: { addMigration } });

		await import('./v354');
		const migration = addMigration.firstCall?.args[0];
		if (!migration) {
			throw new Error('v354 did not register a migration');
		}
		up = async () => {
			await migration.up();
		};
	});

	after(async () => {
		mock.restoreAll();
		await client.close();
		await mongo.stop();
	});

	beforeEach(async () => {
		await rooms().deleteMany({});
		loggerInfo.reset();
	});

	it('schedules rooms with a TTL and no nextClearAt one TTL from now, leaving other rooms alone', async () => {
		const existing = new Date('2026-05-01T00:00:00.000Z');
		await rooms().insertMany([
			{ _id: 'legacy-3d', t: 'c', disappearing: { ttlDays: 3 } },
			{ _id: 'legacy-7d', t: 'p', disappearing: { ttlDays: 7 } },
			{ _id: 'scheduled', t: 'c', disappearing: { ttlDays: 1, nextClearAt: existing } },
			{ _id: 'no-disappearing', t: 'c' },
			{ _id: 'zero-ttl', t: 'c', disappearing: { ttlDays: 0 } },
			{ _id: 'no-ttl-days', t: 'c', disappearing: {} },
		]);

		const startedAt = Date.now();
		await up();
		const finishedAt = Date.now();

		const backfilled = await rooms()
			.find({ _id: { $in: ['legacy-3d', 'legacy-7d'] } })
			.toArray();
		expect(backfilled).to.have.lengthOf(2);
		const byId = new Map(backfilled.map((room) => [room._id, room]));
		for (const [id, ttlDays] of [
			['legacy-3d', 3],
			['legacy-7d', 7],
		] as const) {
			const nextClearAt = byId.get(id)?.disappearing?.nextClearAt;
			expect(nextClearAt).to.be.instanceOf(Date);
			if (!(nextClearAt instanceof Date)) {
				throw new Error(`missing nextClearAt for ${id}`);
			}
			expect(nextClearAt.getTime()).to.be.at.least(startedAt + ttlDays * DAY_MS);
			expect(nextClearAt.getTime()).to.be.at.most(finishedAt + ttlDays * DAY_MS);
		}

		expect((await rooms().findOne({ _id: 'scheduled' }))?.disappearing).to.deep.equal({ ttlDays: 1, nextClearAt: existing });
		expect((await rooms().findOne({ _id: 'no-disappearing' }))?.disappearing).to.be.undefined;
		expect((await rooms().findOne({ _id: 'zero-ttl' }))?.disappearing).to.deep.equal({ ttlDays: 0 });
		expect((await rooms().findOne({ _id: 'no-ttl-days' }))?.disappearing).to.deep.equal({});
		expect(loggerInfo.calledOnceWith(sinon.match({ count: 2 }))).to.be.true;
	});

	it('does not touch rooms that already have nextClearAt when run again', async () => {
		await rooms().insertMany([{ _id: 'legacy', t: 'c', disappearing: { ttlDays: 1 } }]);

		await up();
		const first = await rooms().findOne({ _id: 'legacy' });
		await up();
		const second = await rooms().findOne({ _id: 'legacy' });

		expect(second?.disappearing).to.deep.equal(first?.disappearing);
		expect(loggerInfo.secondCall.args[0]).to.deep.include({ count: 0 });
	});
});
