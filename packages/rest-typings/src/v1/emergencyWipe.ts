import { ajv } from './Ajv';

export type EmergencyWipeSetPasswordProps = {
	password: string;
};

const EmergencyWipeSetPasswordSchema = {
	type: 'object',
	properties: {
		password: {
			type: 'string',
			minLength: 8,
			maxLength: 256,
			description: 'The new emergency wipe password. Must be between 8 and 256 characters long.',
		},
	},
	required: ['password'],
	additionalProperties: false,
};

export const isEmergencyWipeSetPasswordProps = ajv.compile<EmergencyWipeSetPasswordProps>(EmergencyWipeSetPasswordSchema);

export type EmergencyWipeProps = {
	password: string;
};

const EmergencyWipeSchema = {
	type: 'object',
	properties: {
		password: {
			type: 'string',
			minLength: 1,
			maxLength: 256,
			description: 'The emergency wipe password configured by a workspace administrator.',
		},
	},
	required: ['password'],
	additionalProperties: false,
};

export const isEmergencyWipeProps = ajv.compile<EmergencyWipeProps>(EmergencyWipeSchema);

export type EmergencyWipeResult = {
	clearedMessages: number;
	purgedTrashMessages: number;
	deletedFiles: number;
	roomsAffected: number;
};

export type EmergencyWipeLastRun = EmergencyWipeResult & {
	ts: string;
	scope: 'workspace';
	ip: string;
	useragent: string;
};

export type EmergencyWipeStatus = {
	enabled: boolean;
	configured: boolean;
	lastWipe: EmergencyWipeLastRun | null;
};

export type EmergencyWipeEndpoints = {
	'/v1/emergency-wipe/password': {
		POST: (params: EmergencyWipeSetPasswordProps) => void;
	};
	'/v1/emergency-wipe': {
		POST: (params: EmergencyWipeProps) => EmergencyWipeResult;
	};
	'/v1/emergency-wipe/status': {
		GET: (params?: never) => EmergencyWipeStatus;
	};
};
