import type { ExtractDataToParams, IAuditServerActor, IServerEvent, IServerEvents } from '@rocket.chat/core-typings';
import type { InsertOneResult } from 'mongodb';

import type { IBaseModel } from './IBaseModel';

export interface IServerEventsModel extends IBaseModel<IServerEvent> {
	findLastFailedAttemptByIp(ip: string): Promise<IServerEvent | null>;
	findLastFailedAttemptByUsername(username: string): Promise<IServerEvent | null>;
	findLastSuccessfulAttemptByIp(ip: string): Promise<IServerEvent | null>;
	findLastSuccessfulAttemptByUsername(username: string): Promise<IServerEvent | null>;
	countFailedAttemptsByUsernameSince(username: string, since: Date): Promise<number>;
	countFailedAttemptsByIpSince(ip: string, since: Date): Promise<number>;
	findLastEventByTypeAndIp(type: IServerEvent['t'], ip: string): Promise<IServerEvent | null>;
	countEventsByTypeAndIpSince(type: IServerEvent['t'], ip: string, since: Date): Promise<number>;
	countEventsByTypeSince(type: IServerEvent['t'], since: Date): Promise<number>;
	findLastEventByType(type: IServerEvent['t']): Promise<IServerEvent | null>;
	findOldestEventByTypeSince(type: IServerEvent['t'], since: Date): Promise<IServerEvent | null>;
	createAuditServerEvent<K extends keyof IServerEvents, E extends IServerEvents[K]>(
		key: K,
		data: ExtractDataToParams<E>,
		actor: IAuditServerActor,
	): Promise<InsertOneResult<IServerEvent>>;
	createAuditServerEvents<K extends keyof IServerEvents>(
		events: Array<{ key: K; data: ExtractDataToParams<IServerEvents[K]>; actor: IAuditServerActor }>,
	): Promise<void>;
}
