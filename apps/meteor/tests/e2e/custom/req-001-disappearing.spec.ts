import { faker } from '@faker-js/faker';
import type { IMessage, IRoom } from '@rocket.chat/core-typings';
import { MongoClient } from 'mongodb';

import { URL_MONGODB } from '../config/constants';
import { Users } from '../fixtures/userStates';
import { HomeChannel } from '../page-objects';
import { setSettingValueById } from '../utils';
import { expect, test } from '../utils/test';

test.use({ storageState: Users.admin.state });

const DAY_MS = 24 * 60 * 60 * 1000;

test.describe.serial('REQ-001 disappearing messages', () => {
	let poHomeChannel: HomeChannel;
	let connection: MongoClient;
	let channelId: string;
	const channelName = faker.string.uuid();

	const messages = () => connection.db().collection<IMessage>('rocketchat_message');
	const rooms = () => connection.db().collection<IRoom>('rocketchat_room');

	const findMessage = (msg: string) => messages().findOne({ rid: channelId, msg });
	const roomMessages = () => messages().countDocuments({ rid: channelId });

	const forceNextClearPast = async () => {
		const forced = new Date(Date.now() - 60_000);
		await rooms().updateOne({ _id: channelId }, { $set: { 'disappearing.nextClearAt': forced } });
		return forced;
	};

	const expectRoomEmpty = async (getHistoryLength: () => Promise<number>) => {
		await expect.poll(roomMessages, { timeout: 10_000 }).toBe(0);
		await expect.poll(getHistoryLength, { timeout: 10_000 }).toBe(0);
	};

	const withHistoryLength =
		(api: {
			get: (endpoint: string, params?: { roomId: string; count: number }) => Promise<{ json: () => Promise<{ messages: unknown[] }> }>;
		}) =>
		async () => {
			const response = await api.get('/rooms.history', { roomId: channelId, count: 50 });
			const { messages: history } = await response.json();
			return history.length;
		};

	test.beforeAll(async ({ api }) => {
		connection = await MongoClient.connect(URL_MONGODB);
		await setSettingValueById(api, 'Custom_DisappearingMessages_Enabled', true);
		await setSettingValueById(api, 'Deployment_FingerPrint_Verified', true);

		const response = await api.post('/channels.create', { name: channelName });
		const { channel } = await response.json();
		channelId = channel._id;
	});

	test.afterAll(async ({ api }) => {
		await setSettingValueById(api, 'Custom_DisappearingMessages_Enabled', true);
		await connection?.close();
	});

	test.beforeEach(async ({ page }) => {
		poHomeChannel = new HomeChannel(page);
		await poHomeChannel.goto();
	});

	test('clears every message in the room when nextClearAt passes, including messages sent before the TTL was enabled', async ({ api }) => {
		await poHomeChannel.navbar.openChat(channelName);

		const oldText = `before-${faker.string.uuid()}`;
		await poHomeChannel.content.sendMessage(oldText);
		await expect.poll(async () => (await findMessage(oldText)) !== null).toBe(true);

		await poHomeChannel.roomToolbar.openRoomInfo();
		await poHomeChannel.tabs.room.btnEdit.click();
		await poHomeChannel.tabs.editRoom.selectDisappearingMessagesTtl('1 day');
		await poHomeChannel.tabs.editRoom.btnSave.click();
		await poHomeChannel.toastMessage.dismissToast();

		await expect.poll(async () => (await rooms().findOne({ _id: channelId }))?.disappearing?.ttlDays).toBe(1);
		const scheduled = (await rooms().findOne({ _id: channelId }))?.disappearing?.nextClearAt;
		expect(scheduled).toBeInstanceOf(Date);
		if (!scheduled) {
			throw new Error('Expected a next clear time on the room');
		}
		expect(Math.abs(scheduled.getTime() - (Date.now() + DAY_MS))).toBeLessThan(60_000);

		const newText = `after-${faker.string.uuid()}`;
		await poHomeChannel.content.sendMessage(newText);
		await expect.poll(async () => (await findMessage(newText)) !== null).toBe(true);
		expect(await roomMessages()).toBeGreaterThanOrEqual(2);

		const forced = await forceNextClearPast();

		await expectRoomEmpty(withHistoryLength(api));
		await expect(poHomeChannel.content.getMessageByText(oldText)).toHaveCount(0, { timeout: 10_000 });
		await expect(poHomeChannel.content.getMessageByText(newText)).toHaveCount(0, { timeout: 10_000 });

		await expect
			.poll(async () => (await rooms().findOne({ _id: channelId }))?.disappearing?.nextClearAt?.getTime(), { timeout: 10_000 })
			.toBe(forced.getTime() + DAY_MS);
	});

	test('clears again on the next cycle after a new message is sent', async ({ api }) => {
		await poHomeChannel.navbar.openChat(channelName);

		const cycleText = `cycle-${faker.string.uuid()}`;
		await poHomeChannel.content.sendMessage(cycleText);
		await expect.poll(async () => (await findMessage(cycleText)) !== null).toBe(true);
		expect(await roomMessages()).toBe(1);

		const forced = await forceNextClearPast();

		await expectRoomEmpty(withHistoryLength(api));
		await expect(poHomeChannel.content.getMessageByText(cycleText)).toHaveCount(0, { timeout: 10_000 });

		await expect
			.poll(async () => (await rooms().findOne({ _id: channelId }))?.disappearing?.nextClearAt?.getTime(), { timeout: 10_000 })
			.toBe(forced.getTime() + DAY_MS);
	});

	test('keeps remaining messages and removes the clear point after disabling TTL', async ({ api }) => {
		await poHomeChannel.navbar.openChat(channelName);

		const remainingText = `remaining-${faker.string.uuid()}`;
		await poHomeChannel.content.sendMessage(remainingText);
		await expect.poll(async () => (await findMessage(remainingText)) !== null).toBe(true);

		await poHomeChannel.roomToolbar.openRoomInfo();
		await poHomeChannel.tabs.room.btnEdit.click();
		await expect(poHomeChannel.tabs.editRoom.selectDisappearingMessages).toContainText('1 day');

		await poHomeChannel.tabs.editRoom.selectDisappearingMessagesTtl('Off');
		await poHomeChannel.tabs.editRoom.btnSave.click();
		await poHomeChannel.toastMessage.dismissToast();

		await expect.poll(async () => (await rooms().findOne({ _id: channelId }))?.disappearing).toBeUndefined();
		await expect.poll(async () => (await findMessage(remainingText)) !== null).toBe(true);

		await new Promise((resolve) => setTimeout(resolve, 3000));

		expect(await findMessage(remainingText)).not.toBeNull();
		expect(await roomMessages()).toBe(1);
		await expect(poHomeChannel.content.getMessageByText(remainingText)).toBeVisible();

		const response = await api.get('/rooms.history', { roomId: channelId, count: 50 });
		const { messages: history } = await response.json();
		expect(history.map((message: { msg: string }) => message.msg)).toContain(remainingText);
	});
});
