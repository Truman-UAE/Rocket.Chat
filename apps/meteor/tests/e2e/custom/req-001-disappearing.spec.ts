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
	const keptText = `kept-${faker.string.uuid()}`;

	const messages = () => connection.db().collection<IMessage>('rocketchat_message');
	const rooms = () => connection.db().collection<IRoom>('rocketchat_room');

	const findMessage = (msg: string) => messages().findOne({ rid: channelId, msg });

	test.beforeAll(async ({ api }) => {
		connection = await MongoClient.connect(URL_MONGODB);
		await setSettingValueById(api, 'Custom_DisappearingMessages_Enabled', true);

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

	test('deletes messages whose expiry passed, keeps older messages and broadcasts the deletion', async ({ api }) => {
		await poHomeChannel.navbar.openChat(channelName);

		const oldText = `before-${faker.string.uuid()}`;
		await poHomeChannel.content.sendMessage(oldText);
		await expect.poll(async () => (await findMessage(oldText)) !== null).toBe(true);
		expect((await findMessage(oldText))?.expiresAt).toBeUndefined();

		await poHomeChannel.roomToolbar.openRoomInfo();
		await poHomeChannel.tabs.room.btnEdit.click();
		await poHomeChannel.tabs.editRoom.selectDisappearingMessagesTtl('1 day');
		await poHomeChannel.tabs.editRoom.btnSave.click();
		await poHomeChannel.toastMessage.dismissToast();

		await expect.poll(async () => (await rooms().findOne({ _id: channelId }))?.disappearing?.ttlDays).toBe(1);

		const newText = `after-${faker.string.uuid()}`;
		await poHomeChannel.content.sendMessage(newText);
		await expect.poll(async () => (await findMessage(newText)) !== null).toBe(true);

		const newMessage = await findMessage(newText);
		if (!newMessage?.expiresAt) {
			throw new Error('Expected expiresAt on a message sent with a TTL');
		}
		expect(Math.abs(newMessage.expiresAt.getTime() - (newMessage.ts.getTime() + DAY_MS))).toBeLessThan(60_000);

		const historyBefore = await api.get('/rooms.history', { roomId: channelId });
		const { messages: beforeMessages } = await historyBefore.json();
		expect(beforeMessages.find((message: { _id: string }) => message._id === newMessage?._id)?.expiresAt).toBeTruthy();

		await messages().updateOne({ _id: newMessage?._id }, { $set: { expiresAt: new Date(Date.now() - 60_000) } });

		await expect.poll(async () => (await findMessage(newText)) === null, { timeout: 10_000 }).toBe(true);
		await expect(poHomeChannel.content.getMessageByText(newText)).toHaveCount(0, { timeout: 10_000 });

		await expect
			.poll(
				async () => {
					const response = await api.get('/rooms.history', { roomId: channelId, count: 50 });
					const { messages: history } = await response.json();
					return history.some((message: { _id: string }) => message._id === newMessage?._id);
				},
				{ timeout: 10_000 },
			)
			.toBe(false);

		expect(await findMessage(oldText)).not.toBeNull();
		await expect(poHomeChannel.content.getMessageByText(oldText)).toBeVisible();

		await poHomeChannel.content.sendMessage(keptText);
		await expect.poll(async () => (await findMessage(keptText)) !== null).toBe(true);
		expect((await findMessage(keptText))?.expiresAt).toBeInstanceOf(Date);
	});

	test('shows the stored TTL on a fresh load, then stops setting expiresAt after disabling TTL', async () => {
		await poHomeChannel.navbar.openChat(channelName);
		await poHomeChannel.roomToolbar.openRoomInfo();
		await poHomeChannel.tabs.room.btnEdit.click();
		await expect(poHomeChannel.tabs.editRoom.selectDisappearingMessages).toContainText('1 day');

		await poHomeChannel.tabs.editRoom.selectDisappearingMessagesTtl('Off');
		await poHomeChannel.tabs.editRoom.btnSave.click();
		await poHomeChannel.toastMessage.dismissToast();

		await expect.poll(async () => (await rooms().findOne({ _id: channelId }))?.disappearing?.ttlDays).toBeUndefined();
		expect((await findMessage(keptText))?.expiresAt).toBeInstanceOf(Date);

		const plainText = `plain-${faker.string.uuid()}`;
		await poHomeChannel.content.sendMessage(plainText);
		await expect.poll(async () => (await findMessage(plainText)) !== null).toBe(true);
		expect((await findMessage(plainText))?.expiresAt).toBeUndefined();
	});
});
