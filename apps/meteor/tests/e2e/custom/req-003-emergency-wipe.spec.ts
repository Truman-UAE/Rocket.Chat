import { faker } from '@faker-js/faker';

import { Users } from '../fixtures/userStates';
import { createTargetChannelAndReturnFullRoom } from '../utils/create-target-channel';
import { setSettingValueById } from '../utils/setSettingValueById';
import { test, expect } from '../utils/test';

const EMERGENCY_WIPE_PASSWORD = 'correct horse battery staple';
const MESSAGE_TEXT = `emergency-wipe-${faker.string.uuid()}`;

test.use({ storageState: Users.admin.state });

test.describe.serial('REQ-003 emergency wipe', () => {
	let roomId: string;

	test.beforeAll(async ({ api }) => {
		const flagResponse = await setSettingValueById(api, 'Custom_EmergencyWipe_Enabled', true);
		expect(flagResponse.status()).toBe(200);

		const { channel } = await createTargetChannelAndReturnFullRoom(api);
		roomId = channel._id;

		const messageResponse = await api.post('/chat.postMessage', { roomId, text: MESSAGE_TEXT });
		expect(messageResponse.status()).toBe(200);
	});

	test.afterAll(async ({ api }) => {
		await setSettingValueById(api, 'Custom_EmergencyWipe_Enabled', false);
	});

	test('rejects the wipe before an emergency password is set', async ({ api }) => {
		const response = await api.post('/emergency-wipe', { password: EMERGENCY_WIPE_PASSWORD });
		expect(response.status()).toBe(400);

		const historyResponse = await api.get('/channels.history', { roomId });
		expect(historyResponse.status()).toBe(200);
		const { messages } = (await historyResponse.json()) as { messages: { msg?: string }[] };
		expect(messages.some((message) => message.msg === MESSAGE_TEXT)).toBeTruthy();
	});

	test('admin sets the emergency password from workspace settings', async ({ page }) => {
		await page.goto('/admin/settings/EmergencyWipe');

		await page.locator('[data-qa="emergency-wipe-admin-password"]').fill(EMERGENCY_WIPE_PASSWORD);
		await page.locator('[data-qa="emergency-wipe-admin-confirm-password"]').fill(EMERGENCY_WIPE_PASSWORD);
		await page.locator('[data-qa="emergency-wipe-admin-save"]').click();

		await expect(page.locator('[data-qa="emergency-wipe-admin-success"]')).toBeVisible();
	});

	test('wrong password does not wipe any message', async ({ api }) => {
		const response = await api.post('/emergency-wipe', { password: `${EMERGENCY_WIPE_PASSWORD}-wrong` });
		expect(response.status()).toBe(401);

		const historyResponse = await api.get('/channels.history', { roomId });
		expect(historyResponse.status()).toBe(200);
		const { messages } = (await historyResponse.json()) as { messages: { msg?: string }[] };
		expect(messages.some((message) => message.msg === MESSAGE_TEXT)).toBeTruthy();
	});

	test('emergency screen wipes every message content with the right password', async ({ page, api }) => {
		await page.goto('/emergency-wipe');
		const passwordInput = page.locator('[data-qa="emergency-wipe-password"]');
		const submitButton = page.locator('[data-qa="emergency-wipe-submit"]');

		await expect(passwordInput).toBeVisible();
		await passwordInput.fill(`${EMERGENCY_WIPE_PASSWORD}-wrong`);
		await submitButton.click();
		await expect(page.locator('[data-qa="emergency-wipe-error"]')).toBeVisible();

		await passwordInput.fill(EMERGENCY_WIPE_PASSWORD);
		await submitButton.click();
		await expect(page.locator('[data-qa="emergency-wipe-success"]')).toBeVisible();

		const historyResponse = await api.get('/channels.history', { roomId });
		expect(historyResponse.status()).toBe(200);
		const { messages } = (await historyResponse.json()) as { messages: unknown[] };
		expect(messages).toEqual([]);

		const statusResponse = await api.get('/emergency-wipe/status');
		expect(statusResponse.status()).toBe(200);
		const status = (await statusResponse.json()) as {
			success: boolean;
			configured: boolean;
			lastWipe: { ts: string; clearedMessages: number; roomsAffected: number } | null;
		};
		expect(status.success).toBe(true);
		expect(status.configured).toBe(true);
		expect(status.lastWipe?.clearedMessages).toBeGreaterThan(0);
		expect(status.lastWipe?.roomsAffected).toBeGreaterThan(0);
	});

	test('a second wipe with the same password is idempotent', async ({ api }) => {
		const response = await api.post('/emergency-wipe', { password: EMERGENCY_WIPE_PASSWORD });
		expect(response.status()).toBe(200);
		const body = (await response.json()) as { success: boolean; clearedMessages: number };
		expect(body.success).toBe(true);
		expect(body.clearedMessages).toBe(0);

		const historyResponse = await api.get('/channels.history', { roomId });
		expect(historyResponse.status()).toBe(200);
		const { messages } = (await historyResponse.json()) as { messages: unknown[] };
		expect(messages).toEqual([]);
	});

	test('repeated wrong passwords are rate limited without wiping', async ({ api }) => {
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 10 && !statuses.includes(429); attempt++) {
			const response = await api.post('/emergency-wipe', { password: `${EMERGENCY_WIPE_PASSWORD}-${attempt}` });
			statuses.push(response.status());
		}

		expect(statuses).toContain(429);
	});
});
