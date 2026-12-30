import type { ISetting } from '@rocket.chat/core-typings';
import { memo } from 'react';

import { useEditableSettingsGroupSections } from '../../EditableSettingsContext';
import SettingsGroupPage from '../SettingsGroupPage';
import SettingsSection from '../SettingsSection';
import EmergencyWipePasswordForm from './EmergencyWipePasswordForm';

export type EmergencyWipeGroupPageProps = ISetting & {
	onClickBack?: () => void;
};

function EmergencyWipeGroupPage({ _id, i18nLabel, onClickBack, ...group }: EmergencyWipeGroupPageProps) {
	const sections = useEditableSettingsGroupSections(_id);
	const sectionsToRender = sections.length ? sections : [''];
	const solo = sectionsToRender.length === 1;

	return (
		<SettingsGroupPage _id={_id} i18nLabel={i18nLabel} onClickBack={onClickBack} {...group}>
			{sectionsToRender.map((sectionName, index) => (
				<SettingsSection key={sectionName} groupId={_id} sectionName={sectionName} solo={solo}>
					{index === 0 && <EmergencyWipePasswordForm />}
				</SettingsSection>
			))}
		</SettingsGroupPage>
	);
}

export default memo(EmergencyWipeGroupPage);
