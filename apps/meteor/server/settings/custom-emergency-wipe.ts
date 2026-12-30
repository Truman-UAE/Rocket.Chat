import { settingsRegistry } from '.';
import { EMERGENCY_WIPE_ENABLED_SETTING, EMERGENCY_WIPE_PASSWORD_HASH_SETTING } from '../custom/emergency-wipe/constants';

export const createEmergencyWipeSettings = () =>
	settingsRegistry.addGroup('EmergencyWipe', async function addSettings() {
		await this.add(EMERGENCY_WIPE_ENABLED_SETTING, false, {
			type: 'boolean',
			public: true,
			i18nLabel: 'Emergency_wipe_enabled',
			i18nDescription: 'Emergency_wipe_enabled_description',
		});

		await this.add(EMERGENCY_WIPE_PASSWORD_HASH_SETTING, '', {
			type: 'string',
			public: false,
			hidden: true,
			secret: true,
			i18nLabel: 'Emergency_wipe_password',
		});
	});
