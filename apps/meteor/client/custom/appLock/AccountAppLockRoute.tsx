import {
	Button,
	ButtonGroup,
	Field,
	FieldError,
	FieldGroup,
	FieldLabel,
	FieldRow,
	PasswordInput,
	Select,
	ToggleSwitch,
} from '@rocket.chat/fuselage';
import { Page, PageFooter, PageHeader, PageScrollableContentWithShadow } from '@rocket.chat/ui-client';
import { useSetting, useToastMessageDispatch } from '@rocket.chat/ui-contexts';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import ContentColumn from '../../components/ContentColumn';
import NotAuthorizedPage from '../../views/notAuthorized/NotAuthorizedPage';
import { useAppLockContext } from './AppLockContext';
import { isSubtleCryptoAvailable } from './hash';
import {
	APP_LOCK_TIMEOUTS,
	isAppLockTimeout,
	MAX_APP_LOCK_PASSWORD_LENGTH,
	MIN_APP_LOCK_PASSWORD_LENGTH,
	type AppLockTimeout,
} from './storage';

const TIMEOUT_LABEL_KEYS = {
	1: 'App_lock_timeout_1_minute',
	5: 'App_lock_timeout_5_minutes',
	15: 'App_lock_timeout_15_minutes',
	30: 'App_lock_timeout_30_minutes',
} as const satisfies Record<AppLockTimeout, string>;

const AccountAppLockRoute = () => {
	const { t } = useTranslation();
	const dispatchToastMessage = useToastMessageDispatch();
	const enabled = useSetting('Custom_AppLock_Enabled', false);
	const { configured, config, saveConfig, removeConfig } = useAppLockContext();

	const [password, setPassword] = useState('');
	const [confirmPassword, setConfirmPassword] = useState('');
	const [timeoutMinutes, setTimeoutMinutes] = useState<AppLockTimeout>(config.timeoutMinutes);
	const [lockOnHidden, setLockOnHidden] = useState(config.lockOnHidden);
	const [passwordError, setPasswordError] = useState<string | null>(null);
	const [confirmError, setConfirmError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	const isDirty =
		password.length > 0 || confirmPassword.length > 0 || timeoutMinutes !== config.timeoutMinutes || lockOnHidden !== config.lockOnHidden;

	const baseId = useId();
	const passwordId = `${baseId}-password`;
	const confirmPasswordId = `${baseId}-confirm-password`;
	const timeoutId = `${baseId}-timeout`;
	const hiddenId = `${baseId}-hidden`;

	useEffect(() => {
		setTimeoutMinutes(config.timeoutMinutes);
		setLockOnHidden(config.lockOnHidden);
	}, [config.lockOnHidden, config.timeoutMinutes]);

	if (!enabled || !isSubtleCryptoAvailable()) {
		return <NotAuthorizedPage />;
	}

	const timeoutOptions = APP_LOCK_TIMEOUTS.map((minutes) => [String(minutes), t(TIMEOUT_LABEL_KEYS[minutes])] as const);

	const handleSave = async () => {
		setPasswordError(null);
		setConfirmError(null);

		if (password.length < MIN_APP_LOCK_PASSWORD_LENGTH) {
			setPasswordError(t('App_lock_password_min_length', { minLength: MIN_APP_LOCK_PASSWORD_LENGTH }));
			return;
		}
		if (password !== confirmPassword) {
			setConfirmError(t('App_lock_password_mismatch'));
			return;
		}

		setSaving(true);
		try {
			await saveConfig(password, { timeoutMinutes, lockOnHidden });
			setPassword('');
			setConfirmPassword('');
			dispatchToastMessage({ type: 'success', message: t('App_lock_password_saved') });
		} catch (error) {
			dispatchToastMessage({ type: 'error', message: error });
		} finally {
			setSaving(false);
		}
	};

	const handleRemove = () => {
		if (saving) {
			return;
		}
		removeConfig();
		setPassword('');
		setConfirmPassword('');
		setPasswordError(null);
		setConfirmError(null);
		dispatchToastMessage({ type: 'success', message: t('App_lock_password_removed') });
	};

	return (
		<Page>
			<PageHeader title={t('App_lock')} />
			<PageScrollableContentWithShadow>
				<ContentColumn>
					<FieldGroup>
						<Field>
							<FieldLabel htmlFor={passwordId}>{t('App_lock_password')}</FieldLabel>
							<FieldRow>
								<PasswordInput
									id={passwordId}
									maxLength={MAX_APP_LOCK_PASSWORD_LENGTH}
									value={password}
									onChange={(event) => setPassword(event.currentTarget.value)}
									error={passwordError ?? undefined}
								/>
							</FieldRow>
							{passwordError && <FieldError role='alert'>{passwordError}</FieldError>}
						</Field>
						<Field>
							<FieldLabel htmlFor={confirmPasswordId}>{t('App_lock_confirm_password')}</FieldLabel>
							<FieldRow>
								<PasswordInput
									id={confirmPasswordId}
									maxLength={MAX_APP_LOCK_PASSWORD_LENGTH}
									value={confirmPassword}
									onChange={(event) => setConfirmPassword(event.currentTarget.value)}
									error={confirmError ?? undefined}
								/>
							</FieldRow>
							{confirmError && <FieldError role='alert'>{confirmError}</FieldError>}
						</Field>
						<Field>
							<FieldLabel htmlFor={timeoutId}>{t('App_lock_timeout')}</FieldLabel>
							<FieldRow>
								<Select
									id={timeoutId}
									options={timeoutOptions}
									value={String(timeoutMinutes)}
									onChange={(value) => {
										const minutes = Number(value);
										if (isAppLockTimeout(minutes)) {
											setTimeoutMinutes(minutes);
										}
									}}
								/>
							</FieldRow>
						</Field>
						<Field>
							<FieldRow>
								<FieldLabel htmlFor={hiddenId}>{t('App_lock_on_hidden')}</FieldLabel>
								<ToggleSwitch id={hiddenId} checked={lockOnHidden} onChange={(event) => setLockOnHidden(event.currentTarget.checked)} />
							</FieldRow>
						</Field>
					</FieldGroup>
				</ContentColumn>
			</PageScrollableContentWithShadow>
			<PageFooter isDirty={isDirty || configured}>
				<ButtonGroup>
					{configured && (
						<Button disabled={saving} onClick={handleRemove}>
							{t('App_lock_remove')}
						</Button>
					)}
					<Button variant='primary' loading={saving} onClick={handleSave}>
						{t('Save_changes')}
					</Button>
				</ButtonGroup>
			</PageFooter>
		</Page>
	);
};

export default AccountAppLockRoute;
