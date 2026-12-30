import type { IRoom } from '@rocket.chat/core-typings';
import { Logger } from '@rocket.chat/logger';
import { Rooms } from '@rocket.chat/models';
import type { Document, Filter } from 'mongodb';

import { addMigration } from '../../lib/migrations';

const logger = new Logger('Migrations');
const DAY_MS = 24 * 60 * 60 * 1000;

addMigration({
	version: 354,
	name: 'Schedule the next disappearing messages clear on rooms that have a TTL but no nextClearAt',
	async up() {
		const query: Filter<IRoom> = {
			'disappearing.ttlDays': { $gt: 0 },
			'disappearing.nextClearAt': { $exists: false },
		};

		const update: Document[] = [
			{
				$set: {
					'disappearing.nextClearAt': {
						$add: [new Date(), { $multiply: ['$disappearing.ttlDays', DAY_MS] }],
					},
				},
			},
		];

		const { modifiedCount } = await Rooms.updateManyWithoutTimestamp(query, update);
		logger.info({ msg: 'Backfilled disappearing.nextClearAt', count: modifiedCount });
	},
});
