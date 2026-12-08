import React, { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChartColumnIncreasing, Check, Clipboard, ExternalLink, FileText, GitFork, Network, Sigma } from 'lucide-react';

import { PageHead } from './kit';
import './agent-skills.css';

const diagramSource = 'https://github.com/cathrynlavery/diagram-design/tree/dc7df70767806ac6cef06ecef2c179a42002fae7/skills/diagram-design';
const scienceSource = 'https://github.com/K-Dense-AI/scientific-agent-skills/tree/06ce43d059369d7e1d7c3dad9f9df57c120f9368/skills/';

const skills = [
  {
    id: 'diagram-design', title: 'Diagram Design', label: 'Platform diagrams', icon: Network,
    detail: 'See how a feature moves through the screens, services, and data behind it.',
    task: 'Map how an approved release moves from CLOR Console into GitHub Actions. Follow the current code, show who approves it and what happens if a check fails, and produce a standalone diagram a non-developer can read.',
    source: diagramSource, preview: ['Console', 'Console API', 'GitHub Actions'], caption: 'Example · Console release flow',
  },
  {
    id: 'scientific-visualization', title: 'Scientific Visualization', label: 'Charts and figures', icon: ChartColumnIncreasing,
    detail: 'Turn measurements into readable charts with clear units, labels, and uncertainty.',
    task: 'Using the release measurements I provide, make a before-and-after figure. Label the units, show sample sizes, describe the data source, and export a chart I can share.',
    source: scienceSource + 'scientific-visualization', preview: ['Before', 'After'], caption: 'Example · Response time in milliseconds',
  },
  {
    id: 'statistical-analysis', title: 'Statistical Analysis', label: 'Compare results', icon: Sigma,
    detail: 'Check whether a change is larger than the normal variation in your measurements.',
    task: 'Compare the two sets of response-time measurements I provide. Check the assumptions, report the size and uncertainty of the difference, and explain what the data supports in plain language.',
    source: scienceSource + 'statistical-analysis', preview: ['Check the data', 'Compare results', 'Report uncertainty'], caption: 'Example · Before-and-after analysis',
  },
  {
    id: 'scientific-writing', title: 'Scientific Writing', label: 'Research reports', icon: FileText,
    detail: 'Turn evidence and source notes into a structured report with clear findings and limits.',
    task: 'Draft a short evidence report from the notes and sources I provide. Separate observations from interpretation, cite the supporting evidence, flag missing information, and finish with a plain-language summary.',
    source: scienceSource + 'scientific-writing', preview: ['Question', 'Evidence', 'Findings and limits'], caption: 'Example · Evidence report outline',
  },
];

function Preview({ id, preview, caption }) {
  return <figure className="con-skill-preview" data-skill={id}>
    {id === 'scientific-visualization' ? <dl className="con-skill-chart">
      {preview.map((label, index) => <div key={label}>
        <dt>{label}</dt><dd>{index ? '360' : '420'}</dd><dd className="con-skill-bar" aria-hidden="true" />
      </div>)}
    </dl> : <ol className="con-skill-sequence">
      {preview.map((label, index) => <li key={label}>
        {index > 0 && id === 'diagram-design' ? <ArrowRight size={15} aria-hidden="true" /> : null}
        <span>{label}</span>
      </li>)}
    </ol>}
    <figcaption>{caption}</figcaption>
  </figure>;
}

function SkillCard({ skill }) {
  const { id, title, label, icon: Icon, detail, task, source, preview, caption } = skill;
  const [feedback, setFeedback] = useState('');
  const requestDetails = useRef(null);
  const request = 'Use $' + id + ' in the CLOR project. ' + task;

  async function copy() {
    try {
      await navigator.clipboard.writeText(request);
      setFeedback('Copied. Paste it into Codex.');
    } catch {
      requestDetails.current.open = true;
      setFeedback('Clipboard unavailable. Select and copy the request below.');
    }
  }

  return <article className="con-skill-card" data-skill={id} aria-labelledby={id + '-title'}>
    <Preview id={id} preview={preview} caption={caption} />
    <div className="con-skill-content">
      <p className="con-skill-type"><Icon size={16} aria-hidden="true" /> {label}</p>
      <h2 id={id + '-title'}>{title}</h2>
      <p>{detail}</p>
      <div className="con-skill-actions">
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" aria-label={'Copy ' + title + ' request'} onClick={copy}>
          {feedback.startsWith('Copied') ? <Check size={15} aria-hidden="true" /> : <Clipboard size={15} aria-hidden="true" />} Copy request
        </button>
        <a className="con-link" href={source} target="_blank" rel="noreferrer" aria-label={title + ' source'}>
          Source <ExternalLink size={13} aria-hidden="true" />
        </a>
      </div>
      <div className="con-skill-feedback" role="status">{feedback}</div>
      <details ref={requestDetails} className="con-skill-request">
        <summary>View example request</summary>
        <p>{request}</p>
      </details>
    </div>
  </article>;
}

export default function AgentSkills({ go }) {
  return <div className="con-agent-skills">
    <PageHead title="Agent skills" titleClassName="con-display-title">
      <a href="/integrations" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go('/integrations');
      }}><ArrowLeft size={15} aria-hidden="true" /> Integrations</a>
    </PageHead>
    <div className="con-skill-intro">
      <GitFork size={23} aria-hidden="true" />
      <p><strong>Start from an example.</strong> Pick a skill below, copy its request, and paste it into a Codex chat for the CLOR project. Codex uses the skills installed on your computer.</p>
    </div>
    <div className="con-skill-grid">{skills.map((skill) => <SkillCard key={skill.id} skill={skill} />)}</div>
  </div>;
}
