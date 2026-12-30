import { Button, Callout, Field, FieldGroup, FieldLabel, FieldRow, PasswordInput } from '@rocket.chat/fuselage';
import { useEndpoint } from '@rocket.chat/ui-contexts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getErrorMessage } from '../../../../lib/errorHandling';

function EmergencyWipePasswordForm() {
	const { t } = useTranslation();
	const savePassword = useEndpoint('POST', '/v1/emergency-wipe/password');

	const [password, setPassword] = useState('');
	const [confirmation, setConfirmation] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const handleSave = async (): Promise<void> => {
		setError(null);
		setSaved(false);

		if (password.length < 8) {
			setError(t('Emergency_wipe_password_too_short'));
			return;
		}

		if (password !== confirmation) {
			setError(t('Emergency_wipe_password_mismatch'));
			return;
		}

		setIsSubmitting(true);
		try {
			await savePassword({ password });
			setPassword('');
			setConfirmation('');
			setSaved(true);
		} catch (err) {
			setError(getErrorMessage(err, 'Error'));
		} finally {
			setIsSubmitting(false);
		}
	};

	return (
		<FieldGroup>
			<Field>
				<FieldLabel htmlFor='emergency-wipe-admin-password'>{t('Emergency_wipe_password')}</FieldLabel>
				<FieldRow>
					<PasswordInput
						id='emergency-wipe-admin-password'
						data-qa='emergency-wipe-admin-password'
						value={password}
						disabled={isSubmitting}
						autoComplete='new-password'
						onChange={(event) => setPassword(event.currentTarget.value)}
					/>
				</FieldRow>
			</Field>
			<Field>
				<FieldLabel htmlFor='emergency-wipe-admin-confirm-password'>{t('Emergency_wipe_confirm_password')}</FieldLabel>
				<FieldRow>
					<PasswordInput
						id='emergency-wipe-admin-confirm-password'
						data-qa='emergency-wipe-admin-confirm-password'
						value={confirmation}
						disabled={isSubmitting}
						autoComplete='new-password'
						onChange={(event) => setConfirmation(event.currentTarget.value)}
					/>
				</FieldRow>
			</Field>
			<Button
				variant='primary'
				disabled={isSubmitting || !password || !confirmation}
				data-qa='emergency-wipe-admin-save'
				onClick={handleSave}
			>
				{t('Emergency_wipe_set_password')}
			</Button>
			{error && (
				<Callout type='danger' data-qa='emergency-wipe-admin-error'>
					{error}
				</Callout>
			)}
			{saved && (
				<Callout type='success' data-qa='emergency-wipe-admin-success'>
					{t('Emergency_wipe_password_set')}
				</Callout>
			)}
		</FieldGroup>
	);
}

export default EmergencyWipePasswordForm;
