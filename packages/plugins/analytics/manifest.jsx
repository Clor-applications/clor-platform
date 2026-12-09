/* Full-colour navigation icons, like every host's rail (DESIGN.md). */
import { ChartLine, UsersRound } from '@ui/components/ui/navEmoji';

import { Workforce } from './Workforce.jsx';

/**
 * The Analytics plugin (docs/platform/PLUGINS-PLAN.md). Adds an Analytics
 * group to the People rail for companies whose subscription has it. First
 * piece: Workforce, headcount, joiners, leavers and attrition month by month
 * and by department. Books revenue and payroll cost follow once those apps
 * send their events.
 */
export const analyticsPlugin = {
  id: 'analytics',
  name: 'Analytics',
  icon: ChartLine,
  requires: ['people'],
  contributes: {
    rail: [
      {
        app: 'people',
        label: 'Analytics',
        icon: ChartLine,
        items: [
          { key: 'workforce', label: 'Workforce', icon: UsersRound, permission: 'PEOPLE::Employees::VIEW', keywords: ['headcount', 'attrition', 'joiners', 'leavers', 'turnover', 'department'] },
        ],
      },
    ],
    screens: { workforce: Workforce },
  },
};
