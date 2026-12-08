/* Full-colour navigation icons, like every host's rail (DESIGN.md). */
import { FileLock, Scale } from '@ui/components/ui/navEmoji';

import { PeriodLocks } from './PeriodLocks.jsx';

/**
 * The Compliance plugin (docs/platform/PLUGINS-PLAN.md). Adds a Compliance
 * group to the Admin center rail for companies whose subscription has it,
 * beside Payroll, People or Books. First piece: period locks, where a closed
 * period reopens only when a second person approves.
 */
export const compliancePlugin = {
  id: 'compliance',
  name: 'Compliance',
  icon: Scale,
  requires: ['accounting', 'payroll', 'people'],
  contributes: {
    rail: [
      {
        app: 'admin',
        label: 'Compliance',
        icon: Scale,
        items: [
          { key: 'periodLocks', label: 'Period locks', icon: FileLock, permission: ['PAYROLL::Payroll Settings::VIEW', 'ATTENDANCE::Attendance Records::VIEW'], keywords: ['reopen', 'closed month', 'lock', 'audit', 'maker checker'] },
        ],
      },
    ],
    screens: { periodLocks: PeriodLocks },
  },
};
