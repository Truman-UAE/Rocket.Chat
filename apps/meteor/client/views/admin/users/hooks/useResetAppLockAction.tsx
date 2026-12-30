import type { IUser } from '@rocket.chat/core-typings';
import { GenericModal } from '@rocket.chat/ui-client';
import { useSetModal, usePermission, useSetting, useEndpoint, useToastMessageDispatch } from '@rocket.chat/ui-contexts';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import type { AdminUserAction } from './useAdminUserInfoActions';

export const useResetAppLockAction = (userId: IUser['_id']): AdminUserAction | undefined => {
	const { t } = useTranslation();
	const setModal = useSetModal();
	const dispatchToastMessage = useToastMessageDispatch();
	const canResetAppLock = usePermission('edit-other-user-info');
	const appLockEnabled = useSetting('Custom_AppLock_Enabled', false);
	const resetAppLockRequest = useEndpoint('POST', '/v1/users.resetAppLock');

	const resetAppLock = useCallback(async () => {
		try {
			await resetAppLockRequest({ userId });
			dispatchToastMessage({ type: 'success', message: t('App_lock_has_been_reset') });
		} catch (error) {
			dispatchToastMessage({ type: 'error', message: error });
		} finally {
			setModal();
		}
	}, [resetAppLockRequest, setModal, t, userId, dispatchToastMessage]);

	const confirmResetAppLock = useCallback(() => {
		setModal(
			<GenericModal
				variant='danger'
				title={t('Reset_app_lock')}
				onConfirm={resetAppLock}
				onCancel={(): void => setModal()}
				confirmText={t('Reset')}
			>
				{t('App_lock_Reset_Warning')}
			</GenericModal>,
		);
	}, [resetAppLock, t, setModal]);

	return canResetAppLock && appLockEnabled
		? {
				icon: 'key',
				content: t('Reset_app_lock'),
				onClick: confirmResetAppLock,
			}
		: undefined;
};
