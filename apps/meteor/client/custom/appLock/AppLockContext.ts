import { createContext, useContext } from 'react';

import type { AppLockContextValue } from './useAppLock';

export const AppLockContext = createContext<AppLockContextValue | null>(null);

export const useAppLockContext = (): AppLockContextValue => {
	const context = useContext(AppLockContext);

	if (!context) {
		throw new Error('useAppLockContext must be used within AppLockProvider');
	}

	return context;
};
