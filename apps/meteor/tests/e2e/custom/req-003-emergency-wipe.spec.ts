import { faker } from '@faker-js/faker';
import { request as baseRequest } from '@playwright/test';

import { BASE_URL } from '../config/constants';
import { Users } from '../fixtures/userStates';
import { createTargetChannelAndReturnFullRoom } from '../utils/create-target-channel';
import { setSettingValueById } from '../utils/setSettingValueById';
import { test, expect } from '../utils/test';

const EMERGENCY_WIPE_PASSWORD = 'correct horse battery staple';
const MESSAGE_TEXT = `emergency-wipe-${faker.string.uuid()}`;
const TRASHED_MESSAGE_TEXT = `emergency-wipe-trash-${faker.string.uuid()}`;

const adminHeaders = {
	'X-Auth-Token': Users.admin.data.loginToken,
	'X-User-Id': Users.admin.data._id,
};

test.use({ storageState: Users.admin.state });

test.describe.serial('REQ-003 emergency wipe', () => {
	let roomId: string;

	test.beforeAll(async ({ api, request }) => {
		const flagResponse = await setSettingValueById(api, 'Custom_EmergencyWipe_Enabled', true);
		expect(flagResponse.status()).toBe(200);
		await setSettingValueById(api, 'Deployment_FingerPrint_Verified', true);

		const { channel } = await createTargetChannelAndReturnFullRoom(api);
		roomId = channel._id;

		expect((await api.post('/chat.postMessage', { roomId, text: MESSAGE_TEXT })).status()).toBe(200);

		const trashedMessageResponse = await api.post('/chat.postMessage', { roomId, text: TRASHED_MESSAGE_TEXT });
		const trashedMessageBody = (await trashedMessageResponse.json()) as { message: { _id: string } };
		expect((await api.post('/chat.delete', { roomId, msgId: trashedMessageBody.message._id })).status()).toBe(200);

		const uploadResponse = await request.post(`${BASE_URL}/api/v1/rooms.media/${roomId}`, {
			headers: adminHeaders,
			multipart: {
				file: { name: 'emergency-wipe.txt', mimeType: 'text/plain', buffer: Buffer.from('emergency wipe file') },
			},
		});
		expect(uploadResponse.status()).toBe(200);
		const { file } = (await uploadResponse.json()) as { file: { _id: string } };
		const confirmResponse = await request.post(`${BASE_URL}/api/v1/rooms.mediaConfirm/${roomId}/${file._id}`, {
			headers: adminHeaders,
			data: {},
		});
		expect(confirmResponse.status()).toBe(200);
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

	test('anonymous emergency screen wipes content, trash and files with the right password', async ({ browser, api }, testInfo) => {
		const anonymousContext = await browser.newContext({ baseURL: BASE_URL });

		try {
			const page = await anonymousContext.newPage();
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
			await page.screenshot({ path: testInfo.outputPath('req-003-wipe-success.png') });
		} finally {
			await anonymousContext.close();
		}

		const historyResponse = await api.get('/channels.history', { roomId });
		expect(historyResponse.status()).toBe(200);
		const { messages } = (await historyResponse.json()) as { messages: unknown[] };
		expect(messages).toEqual([]);

		const statusResponse = await api.get('/emergency-wipe/status');
		expect(statusResponse.status()).toBe(200);
		const status = (await statusResponse.json()) as {
			success: boolean;
			configured: boolean;
			lastWipe: { ts: string; clearedMessages: number; purgedTrashMessages: number; deletedFiles: number; roomsAffected: number } | null;
		};
		expect(status.success).toBe(true);
		expect(status.configured).toBe(true);
		expect(status.lastWipe?.clearedMessages).toBeGreaterThanOrEqual(2);
		expect(status.lastWipe?.purgedTrashMessages).toBeGreaterThanOrEqual(1);
		expect(status.lastWipe?.deletedFiles).toBeGreaterThanOrEqual(1);
		expect(status.lastWipe?.roomsAffected).toBeGreaterThan(0);
	});

	test('a second unauthenticated wipe with the same password is idempotent', async () => {
		const anonymousApi = await baseRequest.newContext({ baseURL: BASE_URL });

		try {
			const response = await anonymousApi.post('/api/v1/emergency-wipe', { data: { password: EMERGENCY_WIPE_PASSWORD } });
			expect(response.status()).toBe(200);
			const body = (await response.json()) as {
				success: boolean;
				clearedMessages: number;
				purgedTrashMessages: number;
				deletedFiles: number;
			};
			expect(body.success).toBe(true);
			expect(body.clearedMessages).toBe(0);
			expect(body.purgedTrashMessages).toBe(0);
			expect(body.deletedFiles).toBe(0);
		} finally {
			await anonymousApi.dispose();
		}

		const statusResponse = await baseRequest.newContext({ baseURL: BASE_URL });
		try {
			const historyResponse = await statusResponse.get(`/api/v1/channels.history`, {
				headers: adminHeaders,
				params: { roomId },
			});
			expect(historyResponse.status()).toBe(200);
			const { messages } = (await historyResponse.json()) as { messages: unknown[] };
			expect(messages).toEqual([]);
		} finally {
			await statusResponse.dispose();
		}
	});

	test('repeated wrong passwords are rate limited without wiping', async ({ page, api }) => {
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 10 && !statuses.includes(429); attempt++) {
			const response = await api.post('/emergency-wipe', { password: `${EMERGENCY_WIPE_PASSWORD}-${attempt}` });
			statuses.push(response.status());
		}

		expect(statuses).toContain(429);

		await page.goto('/emergency-wipe');
		await page.locator('[data-qa="emergency-wipe-password"]').fill(EMERGENCY_WIPE_PASSWORD);
		await page.locator('[data-qa="emergency-wipe-submit"]').click();
		await expect(page.locator('[data-qa="emergency-wipe-error"]')).toContainText('Too many attempts. Please try again later.');
	});
});
