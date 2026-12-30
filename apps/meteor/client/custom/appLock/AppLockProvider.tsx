import type { ReactNode } from 'react';

import { AppLockContext } from './AppLockContext';
import AppLockOverlay from './AppLockOverlay';
import { useAppLock } from './useAppLock';

export type AppLockProviderProps = {
	children?: ReactNode;
};

const AppLockProvider = ({ children }: AppLockProviderProps) => {
	const value = useAppLock();

	return (
		<AppLockContext.Provider value={value}>
			{children}
			{value.enabled && value.locked && <AppLockOverlay onUnlock={value.unlock} />}
		</AppLockContext.Provider>
	);
};

export default AppLockProvider;
