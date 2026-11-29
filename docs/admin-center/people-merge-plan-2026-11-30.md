# One list of people: merging Members and Company users

Plan for step 7 of `structure-proposal-2026-11-29.md`. Written 30 Nov 2026 from a read of both screens, their
server routes and the database models. The owner took all five recommended decisions of section 3 on 30 Nov 2026
("Yes, start phase 0"). Progress is in section 6.

## 1. Where things stand

Admin center has two lists of the same people.

| | Members | Company users |
|---|---|---|
| Covers | The whole account, every company | The company chosen in the top bar |
| Screen | `apps/admin/src/screens/Members.jsx` | `apps/admin/src/screens/SettingsUsers.jsx` |
| Server list | `GET /account/members/directory` | `GET /orgs/:orgId/users` |
| Who may read it | Account Owner or Administrator | Anyone with the company permission "Users: view" |
| Reads from | `AccountMembership` | `UserOrgMembership` |
| A person is added by | Invitation by email | "Add user" with a password |

Both key on the same `User.id`, so one list is possible. It is not a change of screens alone, for six reasons:

1. **Different door.** An account role does not grant the company permission, and the reverse. Today a company
   administrator who is not an account administrator sees "Members" in the menu and gets an error page.
2. **People in only one list.** A login from another CLOR account that was added to a company has a
   `UserOrgMembership` and no `AccountMembership`: Company users shows them, Members never does. An account member
   in no company shows in Members only.
3. **Three "off" states in three places.** Suspended is `AccountMembership.status`. Inactive is `User.isActive`
   (the whole login). Left is `User.leftAt` with a reason and last working day, and it also sets `isActive` false.
4. **Two removes.** Members' remove deletes the person's direct permissions and writes the account audit; Company
   users' remove writes the company audit and flags records they created. Their refusal rules differ.
5. **Reach.** Every `/orgs/:orgId/users…` route refuses a company other than the current one. Members works across
   companies.
6. **Missing fields.** The members directory has no employee code, mobile, left details, role per branch, branches
   or warehouses.

Two small faults found on the way: the menu shows Members to people the server refuses (point 1), and the Company
users drawer shows a username the server never sends.

## 2. What it becomes

One page, **Members**, with tabs Members · Invited.

- **Rows:** Person (name, employee code under it) · Access (account role, or "Outside" for someone from another
  account) · Roles (in the company being looked at) · Sign-in (authenticator, last sign-in) · Status.
- **Filters:** company, app, access, status, authenticator.
- **Drawer, three parts:**
  1. *Account*: account role, suspend or reinstate, sign out everywhere. Shown to account administrators only.
  2. *This company*: role, roles by branch, branches, warehouses, set a password, mark as left, remove.
  3. *Other companies*: what the person can open there, read-only, with "Switch to {company}" to change it.
- **Add people:** one button, two ways (decision D4).
- "Company users" leaves the menu. Its old address opens Members on the same person.

## 3. Decisions for the owner

**D1. Who sees the list?**
Recommended: account Owners and Administrators see everyone in every company. A company administrator (holding
"Users: view") sees the people of the company they are in, without the Account part of the drawer. Nobody loses
what they can see today, and the error page in point 1 goes.

**D2. One set of status words.**
Recommended: four words, shown the same everywhere.

| Word | Means | Stored as today |
|---|---|---|
| Active | Can sign in | — |
| Invited | Asked, not yet joined | `Invitation` |
| Suspended | Blocked for now, can be put back | `AccountMembership.status = SUSPENDED`, or `User.isActive = false` with no leaving date |
| Left | No longer works here; has a last working day | `User.leftAt` set |

The bare "Inactive" switch on Company users goes; "Suspend" does its job. No data is changed: the columns stay,
the screen reads them into these four words.

**D3. One remove.**
Recommended: one action, "Remove from {company}", that applies the stricter of the two sets of rules (never
yourself; an owner only by an owner; an administrator only by an administrator; never the last administrator) and
writes both audit records.

**D4. Adding a person.**
Recommended: keep both ways behind one "Add people" button. *Invite by email* is the default. *Create with a
password* supports a username for staff without email. An administrator gives them their sign-in details and can reset the password. Companies that require an email address keep that rule.

**D5. People from outside.**
Recommended: show them in the same list with an "Outside" tag (accountants, auditors, a group company's staff).
Their name, email and password belong to their own account, so here they can only be given a role or removed.

## 4. Server work

No database change is expected for phases 1 to 4.

- **S1. One list.** `GET /account/people` returning one row per person: `userId, name, email, code, mobile,
  home ('own' | 'outside'), accountRole, status, left{at, reason, lastWorkingDay}, authenticator, lastSignInAt`,
  and `companies[]` with `orgId, name, isAdmin, roles[{id, name, branchId}], branches[], apps`.
  - An account Owner or Administrator gets every company.
  - Otherwise the caller needs `SETTINGS::Users::VIEW`; they get the current company's people only, with
    `accountRole` left out.
  - It reads both `AccountMembership` and `UserOrgMembership`, so outside people are included.
  - As built: the reply says its `reach` (`account` or `company`). The company reach also leaves out
    `authenticator` and `lastSignInAt`, which the company's users list never showed. An outside person's row has
    `left: null`, no sign-in facts, and per company `outsideAccess` (`ACTIVE`, `SUSPENDED`, `ENDED`). A single
    sign-on session gets the company reach when the account has other companies.
- **S2. One remove.** A single service used by both existing routes, with the rules of D3 and both audit writes.
- **S3. Actions stay where they are.** Role, roles by branch, branches, warehouses, password, leave, reactivate,
  suspend, reinstate and sign-out keep their endpoints and their checks. Company actions keep refusing any company
  but the current one; the drawer offers "Switch to {company}" instead.
- **S4. Tests.** For S1: Owner, account Administrator, company administrator, plain member (refused), an outside
  person (listed, tagged), `accountRole` hidden from a company administrator, a single-sign-on session limited to
  its company. For S2: each refusal rule, both audit records. Existing files to extend:
  `server/src/__tests__/accountMembers.test.ts`, `rbacGuards.test.ts`, `leaversAndArchive.test.ts`.

## 5. Screen work

- **C1.** Members reads `/account/people`; status words of D2; "Outside" tag; filter for Left.
- **C2.** The drawer's "This company" part takes over what Company users does: role, roles by branch, branches,
  warehouses, set a password, mark as left, reactivate, remove. The existing forms move; they are not rewritten.
- **C3.** "Add people" with the two ways of D4.
- **C4.** Company users retires: the screen key `users` opens Members with `user` mapped to `member` and
  `do: 'leave'` kept. Links to update: the search action "Change someone's role", Outside access (two links), the
  setup guide, Books' old `settingsUsers` redirect.
- **C5.** Remove the empty username field from email-based accounts. Show the sign-in username for staff without email.

## 6. Order of work

Each phase is one pull request and can be released on its own. Nothing is taken away until phase 5.

| Phase | Work | Release | Risk |
|---|---|---|---|
| 0 | Company users becomes a third tab of Members ("This company's users"); a company administrator lands on it instead of the error page. **Done 30 Nov 2026.** | Web only | Low |
| 1 | S1 and S4: the one list on the server, with its tests. **Live as `rel-204ebbb`** (PR #493, snapshot `clor-pg-rel-204ebbb`). | API | Low: additive |
| 2 | C1: Members reads the one list; four status words; Outside tag; company administrators can open Members. **Live on app.clor.in at `673aa3e8`** (PR #494). | Web | Medium |
| 3 | C2: the drawer takes over the company actions. **Live on app.clor.in at `11317091`** (PR #495). | Web | Medium: many forms move |
| 4 | S2, C3: one remove, one "Add people". **Live as `rel-afcbc79`** (PR #496, snapshot `clor-pg-rel-afcbc79`). | API and web | Medium: changes who may remove whom |
| 5 | C4, C5: Company users retires; old links redirect; its code and tests are deleted | Web | Low |

Before each API release: the full server test suite, a database snapshot, and the release by `scripts/release-aws.sh`.

## 7. What could go wrong

- **Someone sees more than before.** The list in S1 is the place this could happen. The tests in S4 are written
  first and name each kind of person.
- **Someone loses the page they use.** Phase 0 and phase 2 both make sure a company administrator has a list.
- **Remove becomes stricter.** D3 takes the stricter rule from each side, so a removal that works today may be
  refused. The message says why and who can do it.
- **A status reads differently.** "Inactive" becomes "Suspended" on screen. The help guide and the Hindi text
  change in the same pull request.

## 8. Not in this plan

- Books' own users and company profile screens (its developer's).
- Changing how seats are counted.
- Merging the two audit stores.
