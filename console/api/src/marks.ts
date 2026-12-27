/**
 * What a pull request touches, decided by path (docs/console/CONSOLE-SPEC.md,
 * section 6.3). A pull request marked Workflow, Release or Access cannot be
 * merged from the Console: a change to the release path is not approved by
 * the tool that depends on it.
 */
export type Mark = 'MIGRATION' | 'WORKFLOW' | 'RELEASE' | 'ACCESS' | 'BOOKS' | 'AI_WORKSPACE';

const RULES: Array<[Mark, RegExp]> = [
  ['MIGRATION', /^server\/prisma\/(.+\/)?migrations\//],
  ['MIGRATION', /^console\/api\/migrations\//],
  ['WORKFLOW', /^\.github\//],
  ['RELEASE', /^(scripts\/((release(-aws)?|migrate)\.sh|releaseStamp\.mjs)|deploy\/|cloudbuild[^/]*\.yaml$|console\/api\/Dockerfile$)/],
  ['ACCESS', /^(server\/src\/middleware\/|server\/src\/routes\/auth|console\/api\/)/],
  ['AI_WORKSPACE', /^server\/src\/(routes\/(aiWorkspace|opsAssistants|opsCommunications)\.ts|services\/(aiWorkspace\/|platformSwitches\.ts))/],
  ['AI_WORKSPACE', /^(apps\/admin\/src\/screens\/AiWorkspace|packages\/ops\/(AiWorkspace|SupportDraft|OpsAssistants|CustomerSuccess|CallReplay|Communications|Monitoring|Assignments|TeamManager|Responsibilities|Enquiries|Knowledge))\.jsx$/],
  ['AI_WORKSPACE', /^packages\/(ops\/teamRequest|platform\/clorKnowledge)\.js$/],
  ['AI_WORKSPACE', /^server\/prisma\/platform\/migrations\/\d+_(ai_workspace|ops_communications|ops_replay_rls|ops_whatsapp_replies)/],
  ['BOOKS', /^apps\/accounting\//],
];

export const NO_CONSOLE_MERGE: Mark[] = ['WORKFLOW', 'RELEASE', 'ACCESS'];

export function marksFor(paths: string[]): Mark[] {
  const found = new Set<Mark>();
  for (const path of paths) for (const [mark, rule] of RULES) if (rule.test(path)) found.add(mark);
  return [...found].sort();
}

export const blocksConsoleMerge = (marks: Mark[]) => marks.some((m) => NO_CONSOLE_MERGE.includes(m));

/** Who wrote it, read from the branch and the author: an agent, Dependabot or a person. */
export function writtenBy(branch: string, authorLogin: string, authorIsBot: boolean): 'AGENT' | 'DEPENDABOT' | 'PERSON' {
  if (/^dependabot\//.test(branch) || /^dependabot/i.test(authorLogin)) return 'DEPENDABOT';
  if (/^claude\//.test(branch) || authorIsBot) return 'AGENT';
  return 'PERSON';
}
