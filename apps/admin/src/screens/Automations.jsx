import React from 'react';

import AutomationsList from '@ui/automations/AutomationsList';
import { emoji } from '@ui/components/ui/emoji';
import { ArrowRight } from '@ui/components/ui/lineIcons';
import { PageHead } from './wsKit';
import './workspace.css';
import ReminderRule from './ReminderRule';

const PAGE_ICON = emoji('robot');

export default function Automations({ openScreen }) {
  return (
    <div className="ws ws-automations-page">
      <div className="ws-inner ws-board">
        <AutomationsList
          module="workspace"
          ReviewRow={ReminderRule}
          openScreen={openScreen}
          readOnlyNote="Company profile editors can change these rules."
          renderHeader={(rules) => {
            const enabled = rules.filter((rule) => rule.on).length;
            const counts = rules.length ? `${rules.length} ${rules.length === 1 ? 'rule' : 'rules'} · ${enabled ? `${enabled} on` : 'All off'}` : null;
            return (
              <PageHead
                crumbs={['Apps', 'Automations']}
                icon={PAGE_ICON}
                title="Automations"
                description="Choose when this company’s team gets reminders and check what happened."
                counts={counts}
                actions={openScreen ? (
                  <button type="button" className="ws-btn ws-btn--quiet" onClick={() => openScreen('notifications')}>
                    Email notifications <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : null}
              />
            );
          }}
        />
      </div>
    </div>
  );
}
