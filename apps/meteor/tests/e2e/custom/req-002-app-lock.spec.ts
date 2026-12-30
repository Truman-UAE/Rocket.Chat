import type { Page } from '@playwright/test';

import { ADMIN_CREDENTIALS } from '../config/constants';
import { createAuxContext } from '../fixtures/createAuxContext';
import { Users } from '../fixtures/userStates';
import { AdminUsers, HomeChannel } from '../page-objects';
import { ToastMessages } from '../page-objects/fragments';
import { LoginPage } from '../page-objects/login';
import { setSettingValueById } from '../utils';
import { test, expect } from '../utils/test';

const APP_LOCK_PASSWORD = 'lock-pass-1234';
const ONE_MINUTE_MS = 60_000;

test.use({ storageState: Users.admin.state });

test.describe.serial('REQ-002 app lock', () => {
	test.beforeAll(async ({ api }) => {
		await setSettingValueById(api, 'Custom_AppLock_Enabled', true);
	});

	test.afterAll(async ({ api }) => {
		const response = await setSettingValueById(api, 'Custom_AppLock_Enabled', false);
		expect(response.status()).toBe(200);
	});

	const lockDialog = (page: Page) => page.getByRole('dialog', { name: 'App lock' });

	const configureAppLock = async (page: Page, { lockOnHidden = false } = {}) => {
		await page.goto('/account/app-lock');
		await expect(page.getByRole('heading', { name: 'App lock', exact: true })).toBeVisible({ timeout: 15_000 });

		await page.getByLabel('App lock password', { exact: true }).fill(APP_LOCK_PASSWORD);
		await page.getByLabel('Confirm app lock password', { exact: true }).fill(APP_LOCK_PASSWORD);
		await page.getByLabel('Lock after inactivity').click();
		await page.getByRole('option', { name: '1 minute', exact: true }).click();
		if (lockOnHidden) {
			await page.locator('label', { has: page.getByRole('checkbox', { name: 'Lock when the tab or app is hidden' }) }).click();
		}

		await page.getByRole('button', { name: 'Save changes' }).click();
		await new ToastMessages(page).waitForDisplay({
			type: 'success',
			message: 'App lock password saved',
		});
	};

	const unlock = async (page: Page, password: string) => {
		const dialog = lockDialog(page);
		await dialog.getByLabel('App lock password', { exact: true }).fill(password);
		await dialog.getByRole('button', { name: 'Unlock' }).click();
	};

	test('locks after the idle timeout, rejects a wrong password, unlocks, survives a reload while locked and can be reset by an admin', async ({
		page,
		browser,
	}) => {
		await page.clock.install();

		await test.step('rejects a password shorter than 6 characters', async () => {
			await page.goto('/account/app-lock');
			await expect(page.getByRole('heading', { name: 'App lock', exact: true })).toBeVisible({ timeout: 15_000 });
			await page.getByLabel('App lock password', { exact: true }).fill('12345');
			await page.getByLabel('Confirm app lock password', { exact: true }).fill('12345');
			await page.getByRole('button', { name: 'Save changes' }).click();
			await expect(page.getByText('Password must be at least 6 characters')).toBeVisible();
		});

		await configureAppLock(page);

		await test.step('locks after the idle timeout and covers the viewport', async () => {
			await page.clock.fastForward(ONE_MINUTE_MS + 1000);

			const dialog = lockDialog(page);
			await expect(dialog).toBeVisible();
			await page.screenshot({ path: 'tests/e2e/.playwright/req-002-app-lock-locked.png' });

			const backgroundColor = await dialog.evaluate((element) => window.getComputedStyle(element).backgroundColor);
			expect(backgroundColor).toMatch(/^rgb\(/);

			await page.keyboard.press('Tab');
			await expect(dialog.getByRole('button', { name: 'Unlock' })).toBeFocused();
			await page.keyboard.press('Tab');
			await expect(dialog.getByLabel('App lock password', { exact: true })).toBeFocused();

			await dialog.getByRole('heading', { name: 'App is locked' }).click();
			await page.keyboard.press('Shift+Tab');
			await expect(dialog.getByRole('button', { name: 'Unlock' })).toBeFocused();
			await page.keyboard.press('Tab');
			await expect(dialog.getByLabel('App lock password', { exact: true })).toBeFocused();

			const viewport = page.viewportSize();
			const box = await dialog.boundingBox();
			expect(box).not.toBeNull();
			if (viewport && box) {
				expect(box.x).toBeLessThanOrEqual(0);
				expect(box.y).toBeLessThanOrEqual(0);
				expect(box.width).toBeGreaterThanOrEqual(viewport.width);
				expect(box.height).toBeGreaterThanOrEqual(viewport.height);
			}
		});

		await test.step('a wrong password reports an error and keeps the app locked', async () => {
			await unlock(page, 'wrong-password');
			await expect(lockDialog(page)).toBeVisible();
			await expect(lockDialog(page).getByText('Incorrect password')).toBeVisible();
		});

		await test.step('the correct password unlocks the app', async () => {
			await unlock(page, APP_LOCK_PASSWORD);
			await expect(lockDialog(page)).not.toBeVisible();
			await page.screenshot({ path: 'tests/e2e/.playwright/req-002-app-lock-unlocked.png' });
		});

		await test.step('reloading while locked keeps the app locked', async () => {
			await page.clock.fastForward(ONE_MINUTE_MS + 1000);
			await expect(lockDialog(page)).toBeVisible();

			await page.reload();
			await expect(lockDialog(page)).toBeVisible();

			await unlock(page, APP_LOCK_PASSWORD);
			await expect(lockDialog(page)).not.toBeVisible();
		});

		await test.step('an admin reset unlocks the locked app and clears the app lock', async () => {
			await page.clock.fastForward(ONE_MINUTE_MS + 1000);
			await expect(lockDialog(page)).toBeVisible();

			const { page: adminPage } = await createAuxContext(browser, Users.admin);
			const poAdminUsers = new AdminUsers(adminPage);
			await poAdminUsers.goto();
			await poAdminUsers.searchUser(ADMIN_CREDENTIALS.username);
			await poAdminUsers.dispatchUserAction(ADMIN_CREDENTIALS.username, 'Reset app lock');
			await adminPage.getByRole('dialog', { name: 'Reset app lock' }).getByRole('button', { name: 'Reset', exact: true }).click();
			await adminPage.close();

			await expect(lockDialog(page)).not.toBeVisible();

			await page.clock.fastForward(ONE_MINUTE_MS + 1000);
			await expect(lockDialog(page)).not.toBeVisible();
		});
	});

	test('does not lock when no password is configured', async ({ page }) => {
		await page.clock.install();
		await page.goto('/home');
		await expect(page.getByRole('main')).toBeVisible();

		await page.clock.fastForward(30 * ONE_MINUTE_MS);
		await expect(lockDialog(page)).not.toBeVisible();
	});

	test('locks immediately when locking on hidden is enabled', async ({ page }) => {
		await page.clock.install();
		await configureAppLock(page, { lockOnHidden: true });

		await page.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				get: () => 'hidden',
			});
			document.dispatchEvent(new Event('visibilitychange'));
		});

		await expect(lockDialog(page)).toBeVisible();
	});

	test('removes the app lock from the settings page without editing the form', async ({ page }) => {
		await configureAppLock(page);
		await page.getByRole('button', { name: 'Remove app lock' }).click();
		await new ToastMessages(page).waitForDisplay({ type: 'success', message: 'App lock removed' });

		await page.reload();
		await expect(page.getByRole('heading', { name: 'App lock', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Remove app lock' })).not.toBeVisible();
	});

	test('does not lock when the feature is disabled while a lock is persisted', async ({ page, api }) => {
		await page.clock.install();
		await configureAppLock(page);
		await page.clock.fastForward(ONE_MINUTE_MS + 1000);
		await expect(lockDialog(page)).toBeVisible();

		await setSettingValueById(api, 'Custom_AppLock_Enabled', false);
		await page.reload();

		await expect(lockDialog(page)).not.toBeVisible();
		await expect(page.getByText('You are not authorized to view this page.')).toBeVisible();

		await setSettingValueById(api, 'Custom_AppLock_Enabled', true);
	});

	test('keeps the app lock across a normal logout and login', async ({ page }) => {
		await configureAppLock(page);

		const poHomeChannel = new HomeChannel(page);
		await poHomeChannel.goto();
		await poHomeChannel.navbar.logout();

		// Re-seeds the admin token the shared fixture/API context uses, then logs back in.
		const poLoginPage = new LoginPage(page);
		await poLoginPage.loginByUserState(Users.admin);
		await expect(page.getByRole('main', { name: 'Login', exact: true })).not.toBeVisible();

		await page.goto('/account/app-lock');
		await expect(page.getByRole('heading', { name: 'App lock', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Remove app lock' })).toBeVisible();
	});
});
