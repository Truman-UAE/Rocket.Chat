import { useEndpoint } from '@rocket.chat/ui-contexts';
import { useInfiniteQuery } from '@tanstack/react-query';

import { teamsQueryKeys } from '../../../../../lib/queryKeys';
import { getConfig } from '../../../../../lib/utils/getConfig';
import { mapRoomFromApi } from '../../../../../lib/utils/mapRoomFromApi';

type TeamsChannelListOptions = {
	teamId: string;
	type: 'all' | 'autoJoin';
	text: string;
};

export const useTeamsChannelList = ({ teamId, type, text }: TeamsChannelListOptions) => {
	const listTeamRooms = useEndpoint('GET', '/v1/teams.listRooms');

	const count = parseInt(`${getConfig('teamsChannelListSize', 10)}`, 10);

	return useInfiniteQuery({
		queryKey: teamsQueryKeys.listChannels(teamId, { type, text }),
		queryFn: async ({ pageParam: offset }) => {
			const { rooms, total } = await listTeamRooms({
				teamId,
				offset,
				count,
				filter: text,
				type,
			});

			return {
				items: rooms.map(mapRoomFromApi),
				itemCount: total,
			};
		},
		initialPageParam: 0,
		getNextPageParam: (lastPage, _, lastOffset) => {
			const nextOffset = lastOffset + count;
			if (nextOffset >= lastPage.itemCount) return undefined;
			return nextOffset;
		},
		select: ({ pages }) => ({
			channels: pages.flatMap((page) => page.items),
			total: pages.at(-1)?.itemCount,
		}),
	});
};
