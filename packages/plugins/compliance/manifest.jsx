/* Full-colour navigation icons, like every host's rail (DESIGN.md). */
import { FileLock, FileText, Scale } from '@ui/components/ui/navEmoji';

import { GstReturns } from './GstReturns.jsx';
import { PeriodLocks } from './PeriodLocks.jsx';

/**
 * The Compliance plugin (docs/platform/PLUGINS-PLAN.md). Adds a Compliance
 * group to the Admin center rail for companies whose subscription has it,
 * beside Payroll, People or Books: GST returns, with what is due and the proof
 * of each filing, and period locks, where a closed period reopens only when a
 * second person approves.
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
          { key: 'gstReturns', label: 'GST returns', icon: FileText, permission: ['REPORTS::GSTR-1::VIEW', 'REPORTS::GSTR-3B::VIEW'], keywords: ['gstr-1', 'gstr-3b', 'arn', 'filing', 'due date', 'proof', 'acknowledgement'] },
          { key: 'periodLocks', label: 'Period locks', icon: FileLock, permission: ['PAYROLL::Payroll Settings::VIEW', 'ATTENDANCE::Attendance Records::VIEW'], keywords: ['reopen', 'closed month', 'lock', 'audit', 'maker checker'] },
        ],
      },
    ],
    screens: { gstReturns: GstReturns, periodLocks: PeriodLocks },
  },
};
