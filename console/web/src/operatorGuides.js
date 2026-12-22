// The same route keys drive the page guide and the role-filtered task finder.
export const guides = {
  '/': {
    goal: 'Start your shift',
    purpose: 'Check whether clients can work and who needs your help.',
    steps: [
      'Select Refresh when you start and before sharing an update. After five minutes, refresh to see current results. Preview data is for practice only.',
      'Start with urgent alerts. Open the matching incident and look for Handling this and the next team update. An incident is the team’s record of a problem.',
      'Check Notifications for updates and decisions. Choose Prepare shift handover, review the fresh results and share the note privately. Ask the next person to confirm they will follow up.',
    ],
    verify: 'An alert can clear before a client recovers. Ask support to confirm the original task works before sharing an all-clear.',
    help: 'If a service stops responding or several clients report the same problem, contact the engineer on duty immediately.',
  },
  '/control': {
    goal: 'Check whether an app opens',
    purpose: 'Check public app availability and find the team responsible for the next step.',
    steps: [
      'Find the affected app under App availability. Check when it was last tested.',
      'If it opens, ask which step failed after sign-in. A public page can work while saving a record fails.',
      'Use the support ticket link for one client. For several affected clients, open Monitoring & fixes and check for an existing incident.',
    ],
    verify: 'Check again and ask support to repeat the failed step safely with test data.',
    help: 'Ops has its own sign-in. Ask the Ops lead for access. Release controls start real work and are never needed to check a page.',
  },
  '/notifications': {
    goal: 'Review new alerts and decisions',
    purpose: 'Find warnings, open problems and changes waiting for an owner.',
    steps: [
      'Read active warnings first. An open incident is a problem the team is following. A cleared warning can still need a client check.',
      'Open the item for its latest status. Look for Handling this and the next update time. If overdue, ask privately now. If nobody replies, tell your shift lead.',
      'Mark items read once reviewed. This changes your unread list in this browser only.',
    ],
    verify: 'Reopen the original item to check progress. Reading a notice leaves the problem open.',
    help: 'If the inbox is incomplete, refresh it and check Monitoring & fixes separately.',
  },
  '/explore': {
    goal: 'Learn how an app works',
    purpose: 'Use diagrams and examples to understand where a customer was working.',
    steps: [
      'Choose the product the client used. Compare the example with the screen they described.',
      'Follow the task one step at a time. Write down the first step that behaves differently.',
      'Give support the product, screen and expected result. Engineers can use the file references.',
    ],
    verify: 'Use a test company to confirm the steps. The walkthrough uses examples and cannot confirm a real customer transaction.',
    help: 'If a screen differs, check the client’s role and app version with support before reporting a fault.',
  },
  '/monitoring': {
    goal: 'Investigate a client problem',
    purpose: 'Find an alert or an existing incident and collect enough detail for an engineer.',
    steps: [
      'Match the time and affected service. An alarm is an automatic warning. An incident records the steps staff have taken.',
      'Open the existing incident first. Under Investigate an issue, choose the symptom and copy the issue brief for the internal support case.',
      'Include the app, time with time zone and request ID if shown. An engineer can look it up. Leave out passwords, sign-in codes and private records.',
    ],
    verify: 'Check for a clear alarm and ask support to retest the original action. For payments, check the receipt before anyone retries.',
    help: 'Handling this shows who is investigating. If blank, ask the engineer on duty. Engineers and owners can take responsibility and set the next team update. Ask your shift lead if nobody replies.',
  },
  '/integrations': {
    goal: 'Check a service connection',
    purpose: 'See which outside services the Console can reach and which need setup.',
    steps: [
      'Find the service under Service connections. A linked dashboard is a shortcut and may ask you to sign in.',
      'Open the matching check. Record when it last worked and the message shown now.',
      'For a single client’s device or account, ask Ops to check Broken connections. Keep passwords and access keys out of tickets.',
    ],
    verify: 'Refresh the status after a repair. Confirm a recent record reached its destination before reporting that sync recovered.',
    help: 'Ask engineering to restore a missing connection. Do not reinstall a tool or change keys to test it.',
  },
  '/agent-skills': {
    goal: 'Choose a tool for a report or diagram',
    purpose: 'Read what each optional assistant tool does before using it.',
    steps: [
      'Choose the output you need, such as a diagram or a report. Read the example and requirements.',
      'Use approved sample data. Ask engineering to review any installation or permission request.',
      'Compare the result with the original records before sharing it.',
    ],
    verify: 'Check the figures, dates and labels yourself. A generated summary can miss a detail.',
    help: 'If a tool asks for private files, sign-in details or an unfamiliar permission, stop and ask the owner.',
  },
  '/knowledge': {
    goal: 'Find step-by-step instructions',
    purpose: 'Search for the problem in the words the client used.',
    steps: [
      'Try a short phrase such as “invoice save” or “sign in”. Leave out names and contact details.',
      'Open the matching article and follow the checks in order. Stop at any change outside your role.',
      'Use the verification step and record what you observed in the original case.',
    ],
    verify: 'The client should be able to complete the original task. Reading an article does not fix a service.',
    help: 'If no guide matches, use Investigate an issue in Monitoring & fixes and include the last successful step.',
  },
  '/releases': {
    goal: 'Check whether an update is live',
    purpose: 'Follow a software update from testing through owner approval to customer checks.',
    steps: [
      'Match the version to the approved change. “Main” is the team’s accepted work. It can be ahead of what customers use.',
      'Staging checks the new service without moving customers. It can update the live database. Ask the designated reviewer to check the destination, database changes and recovery plan.',
      'After publication check the shared service, each changed app and the website separately. Ask an authorised tester to sign in and try the changed task.',
    ],
    verify: 'Record the version and test result for each target. If one required site is behind, report a partial release. Missing evidence means unverified.',
    help: 'If you lose the reply, ask the owner to check GitHub Actions before anyone tries again. Review changed versions from the beginning. Rolling back the shared service leaves database and website changes in place.',
  },
  '/pulls': {
    goal: 'Review a proposed software change',
    purpose: 'A pull request is a proposal to change CLOR. The number identifies it on GitHub, where the team stores code.',
    steps: [
      'Search by number, title or author. Open the title and read What happens next.',
      'A draft is still being prepared. If it depends on another proposal, check that one first. Send failed checks to the author.',
      'Merging here adds a reviewed change to main, the team’s shared code. Closing ends the proposal and posts your reason on GitHub.',
    ],
    verify: 'Use Releases to see whether accepted work has reached customers. Passing tests alone cannot prove that.',
    help: 'Ask the author about unexpected files. Leave merging to the owner and avoid closing someone else’s work without agreement.',
  },
  '/log': {
    goal: 'Find who made a change',
    purpose: 'Check recorded Console actions, who performed them and when.',
    steps: [
      'Choose dates in India time. Search by action or reference and load earlier entries if the search is incomplete.',
      'Use Failed actions only to investigate an unsuccessful attempt. Clear the filter to find later attempts.',
      'Record the reference, time and outcome in the internal case. Keep private reasons within the authorised team.',
    ],
    verify: 'Check the affected service or account as well. An entry may only confirm that an action started.',
    help: 'If you see an unfamiliar access change, contact the owner promptly. Do not try to reverse it yourself.',
  },
  '/members': {
    goal: 'Manage staff access to Console',
    purpose: 'Give a verified colleague only the Console access their work requires.',
    steps: [
      'Check their identity and approval through your normal staff process. Look for an existing member first. If the sign-in already belongs to someone, refresh and check that person’s access. Do not create a second account to get around it.',
      'Choose Viewer for monitoring. Engineers can make changes including rollback. Owners can also approve production and manage access.',
      'Review the account and role before confirming. Deliver any setup code privately to that person only.',
    ],
    verify: 'If the list changed or a save stopped, choose Refresh members. Check the active role and the audit log before repeating a change. Ask the member to confirm they can sign in with their own authenticator.',
    help: 'Keep another authorised owner available. If the identity is uncertain or the account is managed elsewhere, stop and contact the responsible owner.',
  },
  '/sign-in': {
    goal: 'Check my sign-in options',
    purpose: 'See which accounts belong to your Console identity.',
    steps: [
      'Check the name and email before connecting anything. Use your own staff identity.',
      'GitHub records software changes under your name. Link it only if your duties require it.',
      'Use the current six-digit number from your authenticator when asked. Keep passwords and codes private.',
    ],
    verify: 'Check the connected account name. If the wrong identity appears, sign out and contact an owner.',
    help: 'If you lose your phone or cannot sign in, ask a Console owner for recovery. Never borrow a colleague’s code.',
  },
  '/overview': {
    goal: 'Read service checks',
    purpose: 'Compare each service’s latest result and see when it was checked.',
    steps: [
      'Select Check again. Start with Failing, then Needs review and Unavailable.',
      'Open the service name to read its details. The API is the shared service that loads and saves information for CLOR apps.',
      'Note the time, service and result. If clients are affected, look for the same problem in Monitoring & fixes.',
    ],
    verify: 'Check the timestamp after refresh. A successful service check only covers that check.',
    help: 'If a check stays unavailable, tell the engineer what could not be confirmed. Never describe missing information as healthy.',
  },
  '/timeline': {
    goal: 'Check what changed around a problem',
    purpose: 'Compare the order of alerts, releases and recorded decisions.',
    steps: [
      'Start with the time the client first noticed the problem. Confirm the time zone.',
      'Look for an alert or release just before that time. Open its original record.',
      'Share the two references with the engineer. Events happening close together can have different causes.',
    ],
    verify: 'Check the original records for updates and record the first successful retest.',
    help: 'If a source is missing or the times disagree, report the gap before anyone decides to reverse a change.',
  },
  '/release-health': {
    goal: 'Check service quality after an update',
    purpose: 'Compare errors and speed before and after the shared service changed.',
    steps: [
      'Match the live version and release time. Monitoring means more observations are needed.',
      'Check whether failures increased or responses slowed. Open any active alert to see who is investigating.',
      'Ask an authorised tester to sign in to each affected app and complete the changed task safely.',
    ],
    verify: 'Verified here covers shared service checks. Record separate results for the website, app screens and client workflows.',
    help: 'If results worsen, contact the engineer and owner with the version, time and affected task. Leave rollback decisions to them.',
  },
};

export const roleNotes = {
  VIEWER: 'You can review results and pass on a reference. An engineer can investigate service problems. An owner handles release decisions and access.',
  ENGINEER: 'You can investigate requests, record incident progress, run tests and prepare changes. Rollback affects customers. Coordinate it with the owner.',
  OWNER: 'You can manage access and make release decisions. Confirm the affected version, approval scope and recovery plan before acting.',
};

export const terms = [
  ['API', 'The shared service that apps use to read and save information.'],
  ['Request ID', 'The reference for one action, such as saving an invoice. It helps an engineer find the matching event.'],
  ['Alert', 'An automatic warning that a check found something unusual. The team still needs to confirm how clients are affected.'],
  ['Incident', 'A problem the team is tracking, with an owner and a history of work.'],
  ['Sync', 'Copying changes between systems. Check which records arrived and which are still waiting.'],
  ['Backup', 'A saved copy for recovery. A failed backup needs investigation even if the app still works.'],
  ['Commit or revision', 'A version identified by a short code. Compare the exact version when checking what changed.'],
  ['Build', 'A prepared copy of the software. It may still be waiting for testing or publication.'],
  ['Staging', 'A place to prepare or test a change before customers use it.'],
  ['Production', 'The live service customers use. Changes here affect real work.'],
  ['Rollback', 'Moving customers back to an earlier service version. Other changes, such as database updates, can remain.'],
  ['Authenticator', 'An app on your phone that generates a short-lived sign-in code. Only enter it on your own sign-in screen.'],
];
