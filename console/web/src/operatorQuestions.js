import { publicationPath } from './publicationStatus';
import { clientMatches, clientQuestions, helpWords, isQuestionName, staffLogin } from './clientQuestions';

// Local help only. These are suggested checks, never a diagnosis or a live status.
const healthQuestion = {
  title: 'Are clients having trouble after an update?',
  match: /\b(release health|(?:slow(?:er)?|errors?|failures?|timeouts?|trouble|problems?) (?:since|after) (?:(?:an?|the|last|latest|new) )*(?:release|update|deployment))\b/,
  path: '/release-health',
  first: 'Compare the live version and time with the first report. Check for a warning and compare failed requests and response times. A change in timing alone cannot prove the update caused the problem.',
  contact: 'If clients are blocked, tell the engineer on duty and the release owner now. Keep customer updates with Support.',
  verify: 'Ask Support to check for a saved record before retrying and confirm the original task after signing in. Verify the published pages separately.',
};

const questions = [
  healthQuestion,
  {
    title: 'The results are old or missing',
    match: /\b(stale|out of date|old results|old data|last checked|not refreshing|refresh(?! (?:access|notices|billing|queue)\b)|missing checks|no results|how recent)\b/,
    path: '/',
    first: 'Open Daily overview and select Refresh. Look at when each check ran. The time the page opened can be later than the check itself.',
    contact: 'If a result is still missing, tell the engineer on duty which check and when. Report any client problems to Support even if the page looks healthy.',
    verify: 'Wait for a new result and ask Support to confirm the original task before telling a client it works.',
  },
  {
    title: 'The screen is blank or keeps loading',
    match: /\b(blank|white screen|loading|stuck|slow|offline|wont open|not opening|down|unavailable)\b/,
    path: '/control',
    first: 'Check when the app last opened for the service check. Ask which screen stopped and whether the client had just saved something.',
    contact: 'Tell Support the app, screen and time. If several clients are blocked, contact the engineer on duty now.',
    verify: 'Ask Support to open the affected screen after sign-in. Check for an existing record before anyone tries to save again.',
  },
  {
    title: 'I cannot sign in to Console',
    match: staffLogin,
    path: '/sign-in',
    first: 'Check you are using your own staff account at console.clor.in. Keep any working session open.',
    contact: 'Ask a Console owner to verify your account and help with recovery. Never share passwords or codes.',
    verify: 'Confirm you can sign in yourself and see the pages for your role.',
  },
  {
    title: 'A connection stopped syncing',
    match: /\b(sync|syncing|device)\b/,
    path: '/integrations',
    first: 'Check the last successful transfer and what is waiting. Keep the connection running and avoid a second import.',
    contact: 'Ask Support to check the affected connection. If several companies are blocked, contact the engineer on duty.',
    verify: 'Confirm the missing records arrived once and the next transfer completed.',
  },
  {
    title: 'I lost my phone or authenticator',
    match: /\b(phone|authenticator|lost access|2fa|two factor)\b/,
    path: '/sign-in',
    first: 'Keep any current session open. If a phone is missing, report it immediately through the approved staff channel.',
    contact: 'Ask a Console owner to verify your identity and help recover access. Never use another person’s sign-in code.',
    verify: 'Confirm that your own sign-in works and the owner has checked access from the lost device.',
  },
  {
    title: 'I can’t see a button or page',
    match: /\b(button|permission|permissions|access denied|greyed out|disabled|forbidden|no access|missing page)\b/,
    path: '/sign-in',
    first: 'Check your account name and role. A Viewer can check results but some actions are hidden or unavailable.',
    contact: 'Give the page name and task to a Console owner. Ask who should do it before requesting more access.',
    verify: 'Confirm the authorised person can do the task using their own account.',
  },
  {
    title: 'Why is the change still a draft?',
    match: /\b(draft|pull request|pr|merge|merged)\b/,
    path: '/pulls',
    first: 'A draft is a proposed change the author is preparing. Search by number. Check the destination, earlier proposals and test results. Passing tests do not remove draft status.',
    contact: 'Ask the author what remains before review. Leave closing or merging the proposal to the person responsible.',
    verify: 'Check that review has started. Even after acceptance, use Releases to confirm what reached clients.',
  },
  {
    title: 'Can we recover the database?',
    match: /\b(backups?|snapshots?|recovery point|restore (?:the )?(?:data|database)|database recovery)\b/,
    path: '/overview',
    first: 'Open Database backup in Overview. Compare the reported time with the last check. An overdue or missing result does not mean client work is lost.',
    contact: 'Tell the engineer on duty and the release owner if the result is missing or overdue. Share the check time privately. Ask them to pause the update and verify the recovery copy. Do not restore data yourself.',
    verify: 'Ask which point in time can be recovered and whether the copy was tested. A rollback moves clients to an earlier service version. It leaves database changes in place.',
  },
  {
    title: 'Why is it in staging?',
    match: /\b(staging|stage|staged)\b/,
    path: '/releases',
    first: 'Staging checks the new service while clients stay on the current version. It can change the live database. Compare the proposed and live versions in Releases.',
    contact: 'Ask the release owner which checks remain and whether the database changed. Moving customers can interrupt their work.',
    verify: 'Only report a live change after checking each destination and getting a signed-in test result.',
  },
  {
    title: 'Did the release request go through?',
    match: /\b(workflow dispatch failed|workflow could not be run|dispatch failed|release (?:failed|did not start|didnt start|request|confirmation)|missing run|rollback failed|could not confirm the request)\b/,
    path: '/releases',
    first: 'Do not send the request again. Check the current run and past releases for the version, time and person who started it. A missing reply can mean the request reached GitHub.',
    contact: 'Ask the release owner to check GitHub Actions. Share the version and time privately. If a run exists, follow that run. If the version changed, ask for a fresh review.',
    verify: 'Confirm the outcome with the owner before retrying. A waiting run still needs a decision. Check Release health and ask Support to test the affected task before telling clients it is fixed.',
  },
  {
    title: 'Who can approve a release?',
    match: /\b(approve|approval|approvals|waiting for review)\b/,
    path: '/releases',
    first: 'Read what will change and which customers or sites it affects. An approval can start a live change.',
    contact: 'Give the version and waiting request to the designated owner. If the version differs or a check failed, leave it waiting and tell them why.',
    verify: 'Check the result of that request. Approval alone does not confirm the release finished.',
  },
  {
    title: 'Is the update live?',
    href: publicationPath,
    match: /\b(live|released|deployed|deploy|published|production|update)\b/,
    path: '/releases',
    first: 'Compare the expected version with the service, apps and website that changed. A completed build only means the files were prepared.',
    contact: 'Give the release owner any missing or different versions. Report which destinations are verified and which are still unknown.',
    verify: 'Ask an authorised tester to sign in and repeat the changed task. A working sign-in page alone is insufficient.',
  },
  {
    title: 'Who should I contact about a warning?',
    contactQuestion: true,
    match: /\b(on duty|on call|shift schedule|backup engineer|who (?:do i|should i|can i|to) (?:call|ask|contact|tell|notify)|who is investigating|whos investigating|no reply|no one answered|no response|escalate|escalation|handover)\b/,
    path: '/monitoring',
    first: 'Find the warning in Monitoring & fixes. Open the existing incident. The name beside Opened by tells you who started the record. Someone else may be investigating.',
    contact: 'Look for Handling this. If the update is overdue, ask that person privately now. If nobody has taken it, ask whoever opened it. If there is no name or no reply, check Engineer on duty in Monitoring & fixes. Try the backup next, then ask your shift lead. Act now if several clients are blocked.',
    verify: 'Get confirmation of who is taking it and when to check back. Keep the same reference. Copying the note alone does not alert anyone.',
  },
  {
    title: 'Can I tell clients the problem is fixed?',
    match: /\b(fixed|recovered|all clear|resolved|incident|alarm|alert|outage)\b/,
    path: '/monitoring',
    first: 'Open the matching incident. Check who recorded the last step and when the last result came in. A cleared warning can precede recovery.',
    contact: 'Ask the engineer investigating for a fresh check and Support for the outcome of the original task. Keep client messages with Support.',
    verify: 'Wait for both checks. If either is missing, say that recovery is still being checked.',
  },
];

export function operatorQuestions(query, screens) {
  const words = helpWords(query);
  const available = question => screens.some(screen => screen.path === question.path);
  if (!query.trim()) return [...clientQuestions, ...questions].filter(available);
  if (!words) return [];
  const matches = ({ match, title }) => match.test(words) || (words.length >= 4 && title.toLowerCase().includes(words));
  const client = clientMatches(query);
  // Give possible exposure of another company's records priority over routine checks.
  if (client.some(q => q.urgent)) return client.filter(q => q.urgent && available(q));
  if (!client.length && matches(healthQuestion) && available(healthQuestion)) return [healthQuestion];
  if (client.length === 1 && isQuestionName(client[0], words) && available(client[0])) return client;
  const explicitRelease = /\b(software|release|deployment|deploy|production|staging|pull request|github)\b/.test(words);
  const teamUpdate = /\b((overdue|missed|next|late|team|incident) update|update (?:is )?(?:overdue|late|missed)|who is handling|handling this)\b/.test(words);
  if (teamUpdate && !explicitRelease && !client.length) {
    return questions.filter(q => q.contactQuestion && available(q));
  }
  // An overdue support call is a ticket deadline. Keep unrelated incident terms searchable.
  const routineCall = client.some(c => c.id === 'client-callback') && /\boverdue (?:support )?call alert\b/.test(words);
  const other = questions.filter(q => {
    // Keep ordinary handovers separate from incident escalation.
    if (q.contactQuestion && client.some(c => c.id === 'client-departure' || c.id === 'staff-ticket-owner' || c.id === 'staff-sales-owner') && !/\b(incident|warning|on duty|on call)\b/.test(words)) return false;
    if (routineCall && q.path === '/monitoring' && !q.match.test(words.replace(/\boverdue (?:support )?call alert\b/g, ''))) return false;
    if (q.path === '/integrations' && client.some(c => c.path === q.path)) return false;
    if (client.length && !explicitRelease && ['/releases', '/pulls', '/sign-in'].includes(q.path)) return false;
    return matches(q);
  });
  return [...client, ...other].filter(available);
}
