import { DISAPPEARING_MESSAGE_TTL_DAYS } from '@rocket.chat/core-typings';
import type { IRoomWithRetentionPolicy, RoomType, MessageTypesValues, DisappearingMessageTtlDays } from '@rocket.chat/core-typings';
import { usePermission } from '@rocket.chat/ui-contexts';
import { useMemo } from 'react';

import { msToTimeUnit, TIMEUNIT } from '../../../../../lib/convertTimeUnit';
import { roomCoordinator } from '../../../../../lib/rooms/roomCoordinator';
import { useRetentionPolicy } from '../../../hooks/useRetentionPolicy';

export type EditRoomInfoFormData = {
	roomName: string;
	roomTopic: string;
	roomAnnouncement: string;
	roomDescription: string;
	roomType: RoomType;
	roomAvatar?: string;
	readOnly: boolean;
	reactWhenReadOnly: boolean;
	archived: boolean;
	joinCodeRequired: boolean;
	hideSysMes: boolean;
	encrypted: boolean;
	retentionEnabled: boolean;
	retentionOverrideGlobal: boolean;
	retentionMaxAge: number;
	retentionExcludePinned: boolean;
	retentionFilesOnly: boolean;
	retentionIgnoreThreads: boolean;
	disappearingTtlDays: '0' | `${DisappearingMessageTtlDays}`;
	showChannels: boolean;
	showDiscussions: boolean;
	joinCode: string;
	systemMessages: MessageTypesValues[];
};

const toDisappearingTtlFormValue = (ttlDays: number | undefined): '0' | `${DisappearingMessageTtlDays}` => {
	const allowed = DISAPPEARING_MESSAGE_TTL_DAYS.find((days) => days === ttlDays);
	return allowed ? `${allowed}` : '0';
};

export const useEditRoomInitialValues = (room: IRoomWithRetentionPolicy): Partial<EditRoomInfoFormData> => {
	const retentionPolicy = useRetentionPolicy(room);
	const canEditRoomRetentionPolicy = usePermission('edit-room-retention-policy', room._id);

	const {
		t,
		ro,
		archived,
		topic,
		description,
		announcement,
		joinCodeRequired,
		sysMes,
		encrypted,
		retention,
		reactWhenReadOnly,
		disappearing,
	} = room;

	return useMemo(
		(): Partial<EditRoomInfoFormData> => ({
			roomName: t === 'd' && room.usernames ? room.usernames.join(' x ') : roomCoordinator.getRoomName(t, room),
			roomType: t,
			readOnly: !!ro,
			reactWhenReadOnly,
			archived: !!archived,
			roomTopic: topic ?? '',
			roomDescription: description ?? '',
			roomAnnouncement: announcement ?? '',
			roomAvatar: undefined,
			joinCode: '',
			joinCodeRequired: !!joinCodeRequired,
			systemMessages: Array.isArray(sysMes) ? sysMes : [],
			hideSysMes: Array.isArray(sysMes) ? !!sysMes?.length : !!sysMes,
			encrypted,
			disappearingTtlDays: toDisappearingTtlFormValue(disappearing?.ttlDays),
			...(canEditRoomRetentionPolicy &&
				retentionPolicy?.enabled && {
					retentionEnabled: retention?.enabled ?? retentionPolicy.isActive,
					retentionOverrideGlobal: !!retention?.overrideGlobal,
					retentionMaxAge: retention?.maxAge ?? msToTimeUnit(TIMEUNIT.days, retentionPolicy.maxAge),
					retentionExcludePinned: retention?.excludePinned ?? retentionPolicy.excludePinned,
					retentionFilesOnly: retention?.filesOnly ?? retentionPolicy.filesOnly,
					retentionIgnoreThreads: retention?.ignoreThreads ?? retentionPolicy.ignoreThreads,
				}),
		}),
		[
			announcement,
			archived,
			description,
			disappearing,
			joinCodeRequired,
			retention,
			retentionPolicy,
			ro,
			room,
			sysMes,
			t,
			topic,
			encrypted,
			reactWhenReadOnly,
			canEditRoomRetentionPolicy,
		],
	);
};
