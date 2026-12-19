import React from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { useCanActForSelf } from '@ui/timeOff/shared';
import useRequest from '@ui/components/ui/useRequest';
import { getMyLeave } from '../../../attendance/src/api/attendance';
import { balanceWords } from '../screens/HomeMyLeave';
import './LeaveActions.css';

const everyday = ['myLeave', 'leaveRequests', 'leaveBalances', 'leaveCalendar', 'leavePeriod'];
const more = [
  ['Team', ['timeOverview', 'leaveRegister', 'leaveSummary', 'standIns']],
  ['Policy & calendar', ['leaveTypes', 'holidays', 'workingWeek', 'leaveBlocks', 'approvalRules', 'leaveYearEnd']],
];

export default function LeaveActions({ pages, navItems, openScreen }) {
  const allowed = new Map([...navItems, ...pages].map((page) => [page.key, page]));
  const personal = useRequest(getMyLeave, [], { enabled: allowed.has('myLeave') });
  const canApply = useCanActForSelf() && allowed.has('myLeave') && !!personal.data?.types?.length;
  const balance = balanceWords(personal.data?.types);
  const period = personal.data?.period?.label;
  const waiting = personal.data?.requests?.filter((request) => request.status === 'PENDING').length;
  const available = (keys) => keys.map((key) => allowed.get(key)).filter(Boolean);
  const actions = available(everyday);
  const groups = more.map(([label, keys]) => [label, available(keys)]).filter(([, items]) => items.length);
  if (!actions.length && !allowed.has('leaveTypes')) return null;
  const link = ({ key, label, icon: Icon }) => (
    <button key={key} type="button" className="people-leave-action" onClick={() => openScreen(key)}>
      {Icon && <Icon size={18} aria-hidden="true" />}
      <span>{label}</span><ArrowRight size={15} aria-hidden="true" />
    </button>
  );
  return <nav className="people-leave-actions" aria-label="Leave tools">
    <div className="people-block-head">
      <div>
        <h2 className="people-block-title">Leave</h2>
        {personal.data && (period || balance || waiting > 0) && <p className="ui-caption tabular-nums">
          {[period, balance && 'Available · ' + balance, waiting > 0 && `${waiting} awaiting approval`].filter(Boolean).join(' · ')}
        </p>}
      </div>
      {canApply && <button type="button" className="ui-btn ui-btn-secondary" onClick={() => openScreen('myLeave', { ask: '1' })}>Apply for leave</button>}
    </div>
    <div className="people-leave-actions-list">{actions.map(link)}</div>
    {groups.length > 0 && <details>
      <summary><ChevronDown size={16} aria-hidden="true" />{groups.length === 2 ? 'Team, policies & holidays' : groups[0][0]}</summary>
      {groups.map(([label, items]) => <div key={label} className="people-leave-actions-list">{items.map(link)}</div>)}
    </details>}
  </nav>;
}
