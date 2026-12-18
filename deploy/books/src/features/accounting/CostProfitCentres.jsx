import React, { useState } from 'react';
import { useFeatures } from '../../permissions/useFeatures';
import DimensionMasters from './DimensionMasters';
import DimensionSettings from './DimensionSettings';

const TYPES = [
  { kind: 'COST_CENTRE', permission: 'Cost Centers' },
  { kind: 'PROFIT_CENTRE', permission: 'Cost Centers' },
];

export default function CostProfitCentres({ currentCompany, can = () => false }) {
  const { isEnabled } = useFeatures();
  const available = isEnabled('costCenters') ? TYPES.filter((type) => can(`MASTERS::${type.permission}::VIEW`)) : [];
  const [settingsOpen, setSettingsOpen] = useState(false);
  if (!available.length) return null;
  if (settingsOpen && can('SETTINGS::Centre Settings::VIEW')) return <DimensionSettings
    key={currentCompany?.id || ''}
    currentCompany={currentCompany}
    canEdit={can('SETTINGS::Centre Settings::EDIT')}
    onBack={() => setSettingsOpen(false)}
  />;
  return <DimensionMasters
    key={currentCompany?.id || ''}
    currentCompany={currentCompany}
    availableKinds={available.map((item) => item.kind)}
    onOpenSettings={can('SETTINGS::Centre Settings::VIEW') ? () => setSettingsOpen(true) : null}
    canCreateKinds={available.filter((type) => can(`MASTERS::${type.permission}::CREATE`)).map((type) => type.kind)}
    canEditKinds={available.filter((type) => can(`MASTERS::${type.permission}::EDIT`)).map((type) => type.kind)}
  />;
}
