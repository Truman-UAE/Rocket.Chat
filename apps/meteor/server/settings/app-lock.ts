import { settingsRegistry } from '.';

export const createAppLockSettings = () =>
	settingsRegistry.addGroup('App_lock', async function () {
		await this.add('Custom_AppLock_Enabled', false, {
			type: 'boolean',
			public: true,
			i18nLabel: 'App_lock',
			i18nDescription: 'App_lock_Enabled_Description',
		});
	});
