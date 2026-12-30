import type { IAuditServerEventType } from '../IServerEvent';

export interface IServerEventEmergencyWipePerformed extends IAuditServerEventType<
	| { key: 'clearedMessages'; value: number }
	| { key: 'purgedTrashMessages'; value: number }
	| { key: 'deletedFiles'; value: number }
	| { key: 'roomsAffected'; value: number }
	| { key: 'scope'; value: 'workspace' }
	| { key: 'ip'; value: string }
	| { key: 'useragent'; value: string }
> {
	t: 'emergency-wipe.performed';
}

export interface IServerEventEmergencyWipeFailed extends IAuditServerEventType<
	{ key: 'ip'; value: string } | { key: 'useragent'; value: string }
> {
	t: 'emergency-wipe.failed';
}

export interface IServerEventEmergencyWipeAttempt extends IAuditServerEventType<
	{ key: 'ip'; value: string } | { key: 'useragent'; value: string }
> {
	t: 'emergency-wipe.attempt';
}
