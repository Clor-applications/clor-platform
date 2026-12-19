import React from 'react';

import SharedDataHealth from '@ui/personnel/DataHealth';

export const DataHealth = (props) => <SharedDataHealth {...props} app="people" localScreens={['employees', 'lifecycleChanges']} screenMap={{ transfer: 'lifecycleChanges' }} />;
