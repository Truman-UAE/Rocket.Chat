import { ClientSafeError } from '@rocket.chat/core-services';
import type { IAuditServerActor, IServerEvent } from '@rocket.chat/core-typings';
import { ServerEvents, Settings } from '@rocket.chat/models';
import {
	ajv,
	isEmergencyWipeProps,
	isEmergencyWipeSetPasswordProps,
	validateBadRequestErrorResponse,
	validateForbiddenErrorResponse,
	validateInternalErrorResponse,
	validateSuccessResponse,
	validateUnauthorizedErrorResponse,
} from '@rocket.chat/rest-typings';
import type { EmergencyWipeLastRun, EmergencyWipeResult } from '@rocket.chat/rest-typings';

import { EMERGENCY_WIPE_ENABLED_SETTING, EMERGENCY_WIPE_PASSWORD_HASH_SETTING } from '../../custom/emergency-wipe/constants';
import { hashEmergencyWipePassword, verifyEmergencyWipePassword } from '../../custom/emergency-wipe/password';
import {
	discardEmergencyWipeAttempt,
	getEmergencyWipeLockout,
	getEmergencyWipeVerificationRetryAfter,
	hasEmergencyWipeVerificationBudget,
	recordEmergencyWipeAttempt,
	recordEmergencyWipeFailure,
} from '../../custom/emergency-wipe/rateLimit';
import { wipeWorkspaceMessages } from '../../custom/emergency-wipe/wipe';
import { notifyOnSettingChangedById } from '../../lib/notifyListener';
import { settings } from '../../settings';
import { updateAuditedByUser } from '../../settings/lib/auditedSettingUpdates';
import { API } from '../api';

const emergencyWipeResponseSchema = ajv.compile<EmergencyWipeResult & { success: true }>({
	type: 'object',
	properties: {
		success: { type: 'boolean', enum: [true] },
		clearedMessages: { type: 'number' },
		purgedTrashMessages: { type: 'number' },
		deletedFiles: { type: 'number' },
		roomsAffected: { type: 'number' },
	},
	required: ['success', 'clearedMessages', 'purgedTrashMessages', 'deletedFiles', 'roomsAffected'],
	additionalProperties: false,
});

const emergencyWipeStatusResponseSchema = ajv.compile<{
	success: true;
	enabled: boolean;
	configured: boolean;
	lastWipe: EmergencyWipeLastRun | null;
}>({
	type: 'object',
	properties: {
		success: { type: 'boolean', enum: [true] },
		enabled: { type: 'boolean' },
		configured: { type: 'boolean' },
		lastWipe: {
			anyOf: [
				{ type: 'null' },
				{
					type: 'object',
					properties: {
						ts: { type: 'string' },
						scope: { type: 'string', enum: ['workspace'] },
						clearedMessages: { type: 'number' },
						purgedTrashMessages: { type: 'number' },
						deletedFiles: { type: 'number' },
						roomsAffected: { type: 'number' },
						ip: { type: 'string' },
						useragent: { type: 'string' },
					},
					required: ['ts', 'scope', 'clearedMessages', 'purgedTrashMessages', 'deletedFiles', 'roomsAffected', 'ip', 'useragent'],
					additionalProperties: false,
				},
			],
		},
	},
	required: ['success', 'enabled', 'configured', 'lastWipe'],
	additionalProperties: false,
});

const asNumber = (value: unknown): number => (typeof value === 'number' ? value : 0);
const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

const eventDataToLastRun = (event: IServerEvent | null): EmergencyWipeLastRun | null => {
	if (!event) {
		return null;
	}

	const data = new Map((event.data ?? []).map(({ key, value }) => [key, value]));

	return {
		ts: event.ts.toISOString(),
		scope: 'workspace',
		clearedMessages: asNumber(data.get('clearedMessages')),
		purgedTrashMessages: asNumber(data.get('purgedTrashMessages')),
		deletedFiles: asNumber(data.get('deletedFiles')),
		roomsAffected: asNumber(data.get('roomsAffected')),
		ip: asString(data.get('ip')),
		useragent: asString(data.get('useragent')),
	};
};

API.v1.post(
	'emergency-wipe/password',
	{
		summary: 'Set Emergency Wipe Password',
		tags: ['Emergency Wipe'],
		description: `Sets the workspace emergency wipe password. Only a hash with salt is stored; the plaintext password is never returned or logged.

**Permission required**: \`edit-privileged-setting\`

### Changelog
| Version | Description |
| ------- | ----------- |
| 9.3.0   | Added       |`,
		authRequired: true,
		permissionsRequired: {
			POST: { operation: 'hasAll', permissions: ['edit-privileged-setting'] },
		},
		twoFactorRequired: true,
		body: isEmergencyWipeSetPasswordProps,
		response: {
			200: validateSuccessResponse,
			400: validateBadRequestErrorResponse,
			401: validateUnauthorizedErrorResponse,
			403: validateForbiddenErrorResponse,
		},
	},
	async function action() {
		const { password } = this.bodyParams;
		const passwordHash = await hashEmergencyWipePassword(password);
		const auditSettingOperation = updateAuditedByUser({
			_id: this.userId,
			username: this.user.username,
			ip: this.requestIp ?? '',
			useragent: this.request.headers.get('user-agent') ?? '',
		});

		const result = await auditSettingOperation(Settings.updateValueById, EMERGENCY_WIPE_PASSWORD_HASH_SETTING, passwordHash);
		if (!result.matchedCount && !result.modifiedCount) {
			return API.v1.failure('Emergency wipe password could not be saved');
		}

		const setting = await Settings.findOneById(EMERGENCY_WIPE_PASSWORD_HASH_SETTING);
		if (setting) {
			settings.set(setting);
			await notifyOnSettingChangedById(EMERGENCY_WIPE_PASSWORD_HASH_SETTING);
		}

		return API.v1.success();
	},
);

API.v1.get(
	'emergency-wipe/status',
	{
		summary: 'Get Emergency Wipe Status',
		tags: ['Emergency Wipe'],
		description: `Returns whether the emergency wipe is enabled and configured, and the latest wipe audit entry.

**Permission required**: \`view-privileged-setting\`

### Changelog
| Version | Description |
| ------- | ----------- |
| 9.3.0   | Added       |`,
		authRequired: true,
		permissionsRequired: {
			GET: { operation: 'hasAll', permissions: ['view-privileged-setting'] },
		},
		response: {
			200: emergencyWipeStatusResponseSchema,
			401: validateUnauthorizedErrorResponse,
			403: validateForbiddenErrorResponse,
		},
	},
	async function action() {
		const enabled = Boolean(settings.get<boolean>(EMERGENCY_WIPE_ENABLED_SETTING));
		const configured = Boolean(settings.get<string>(EMERGENCY_WIPE_PASSWORD_HASH_SETTING));
		const lastEvent = await ServerEvents.findLastEventByType('emergency-wipe.performed');

		return API.v1.success({
			enabled,
			configured,
			lastWipe: eventDataToLastRun(lastEvent),
		});
	},
);

API.v1.post(
	'emergency-wipe',
	{
		summary: 'Emergency Wipe Messages',
		tags: ['Emergency Wipe'],
		description: `Wipes the content of every message in the workspace, hides the messages while keeping their metadata, purges message trash and deletes uploaded files from storage. The emergency wipe password is the only authentication required.

Repeated calls are idempotent. Wrong passwords are rate limited and backed off per IP.

### Changelog
| Version | Description |
| ------- | ----------- |
| 9.3.0   | Added       |`,
		authRequired: false,
		rateLimiterOptions: {
			numRequestsAllowed: 10,
			intervalTimeInMS: 60_000,
		},
		body: isEmergencyWipeProps,
		response: {
			200: emergencyWipeResponseSchema,
			400: validateBadRequestErrorResponse,
			401: validateUnauthorizedErrorResponse,
			403: validateForbiddenErrorResponse,
			429: validateInternalErrorResponse,
		},
	},
	async function action() {
		const enabled = Boolean(settings.get<boolean>(EMERGENCY_WIPE_ENABLED_SETTING));
		if (!enabled) {
			return API.v1.forbidden('Emergency wipe is disabled');
		}

		const passwordHash = settings.get<string>(EMERGENCY_WIPE_PASSWORD_HASH_SETTING);
		if (!passwordHash) {
			return API.v1.failure('Emergency wipe password is not configured', 'error-emergency-wipe-not-configured');
		}

		const ip = this.requestIp ?? '';
		const useragent = this.request.headers.get('user-agent') ?? '';

		// Record the attempt before verifying so concurrent requests count toward the lockout and budget.
		const attemptId = await recordEmergencyWipeAttempt({ ip, useragent });
		const now = new Date();
		if (!(await hasEmergencyWipeVerificationBudget(now))) {
			await discardEmergencyWipeAttempt(attemptId);
			const retryAfterSeconds = await getEmergencyWipeVerificationRetryAfter(now);
			this.response.headers.set('Retry-After', String(retryAfterSeconds));
			throw new ClientSafeError('error-too-many-requests', `Too many requests. Try again in ${retryAfterSeconds} seconds.`);
		}
		if (!(await verifyEmergencyWipePassword(this.bodyParams.password, passwordHash))) {
			const lockout = await getEmergencyWipeLockout(ip, new Date());
			await recordEmergencyWipeFailure({ ip, useragent });
			if (lockout.locked) {
				this.response.headers.set('Retry-After', String(lockout.retryAfterSeconds));
				throw new ClientSafeError('error-too-many-requests', `Too many requests. Try again in ${lockout.retryAfterSeconds} seconds.`);
			}
			return API.v1.unauthorized('Invalid emergency wipe password');
		}

		const result = await wipeWorkspaceMessages();
		const actor: IAuditServerActor =
			this.userId && this.user
				? { type: 'user', _id: this.userId, username: String(this.user.username), ip, useragent }
				: { type: 'system', reason: 'emergency-wipe', ip };

		await ServerEvents.createAuditServerEvent('emergency-wipe.performed', { ...result, scope: 'workspace', ip, useragent }, actor);

		return API.v1.success(result);
	},
);
