# Admin center: what to show, how to show it, and which pages to keep

Proposal accepted by the owner on 29 Nov 2026 ("Yes, start step 1"). Based on a read of every Admin center screen
in `apps/admin` and on how Microsoft 365 admin center and Google Workspace Admin console arrange the same jobs.
Progress is in section 6.

## 1. What was wrong

Admin center had **6 modules and 31 pages** (30 in the menu, 1 reachable only from other apps). The same facts were
shown in many places, so a person could not tell which page was the real one.

| The same thing | Where it appeared |
|---|---|
| Who works here | Members, Company users, Account settings "People", Companies drawer "People" |
| Adding a person | Invitations, Company users "Add user", Accountants "Add accountant"; "Invite people" on three more pages |
| Editing what a role may do | Roles, and a hidden Permissions page that edits the same thing a second way |
| Seats by app | Billing & seats, Usage, Apps, Home |
| Plan and limits | Billing & seats, Usage, Account settings, Companies, Home |
| Invoices | Billing & seats (latest 3), Invoices |
| List of companies | Companies, Account settings, Home |
| History of changes | Activity, Audit log, and extracts on Home, Access overview, Security overview |
| Sign-in methods | Sign-in rules, Single sign-on, Integrations |
| Export and closing | Data, Data export, Close company, Account settings |
| Help | Home card, Help and support page, the Help menu in the top bar |

Three pages (Access overview, Security overview, Data) held almost nothing of their own: figures and links.

## 2. The rule that removes duplicates

**Every fact has one home page.** Another page may show that fact only as a single figure that links to its home.
No second table, no second form.

## 3. Target structure: 7 modules, 20 pages

| Module | Pages | What moves in |
|---|---|---|
| **Home** | Home · Inbox · Support | Activity leaves (see Security). Help card leaves Home |
| **Users & access** | Members · Roles · Outside access | Members takes in *Company users* and *Invitations* (a tab "Invited"). Roles takes in the hidden *Permissions* page. Outside access = *Accountants* and *Support access* as two tabs. *Access overview* is removed; its figures become the count line on Members |
| **Companies** | Companies · Branches | Its own module. *Company profile* becomes a tab inside a company |
| **Apps** | Apps · Integrations · Automations · Email notifications | No change |
| **Billing** | Plan & seats · Invoices | Renamed from "Plan". *Usage* becomes a tab on Plan & seats. The 3-invoice extract leaves Plan & seats |
| **Security** | Sign-in rules · Single sign-on · Keys & tokens · Audit log | *Security overview* removed. Audit log takes in *Company activity* (a switch: account or a company's records). The sign-in methods panel leaves Sign-in rules |
| **Settings** | Account · Data & closing | Account keeps only name and owner. *Data*, *Data export* and *Close company* become one page, closing last |

The module is "Users & access", not "People & access": People is the name of an app (owner, 17 Nov 2026).

**Pages removed or merged (11):** Activity, Company profile, Company users, Invitations, Support access, Access
overview, Usage, Security overview, Data, Close company, Permissions.

## 4. What each page shows

**Home** answers one question: what needs me today? Only things no other page has:
- Count line: "3 things to do, 2 urgent · 3 of 5 apps on · 4 invitations waiting".
- **Top actions:** rows of tag, title, one line, one button. Urgent first.
- **Today in your apps:** one line per app (in today 34 of 40; pay run in review).
- **Four cards, one figure each, each a link:** Members, Apps, Plan, Security.
- Leaving Home: the companies table, seats ledger, recent activity list, help card.

| Page | Main thing on it | Columns or sections | One primary action |
|---|---|---|---|
| Inbox | What waits on you | To decide · Your tasks · Updates | — |
| Support | Your tickets | Ticket · Status · Updated | New ticket |
| Members | Everyone with access | Person · Access · Roles · Sign-in · Status. Tabs: Active · Invited · Left. Drawer: role per company, branches, suspend, sign out, leaving | Invite people |
| Roles | What each role may do | Role · Description · Opens · People; one permission matrix | Add role |
| Outside access | People outside the company | Tabs Accountants · CLOR support. Who · May · Status · Until | Add accountant |
| Companies | Every company on the account | Company · GSTIN · PAN · Apps · Members · Status. Inside one: Overview · Profile · People | Add company |
| Branches | Places of business | Branch · Type · State · GSTIN · Status | Add branch |
| Apps | What is switched on | One row per app: state, people, seats used | Compare plans |
| Integrations | What CLOR is connected to | Connected · Can be connected | — |
| Plan & seats | What you pay for | Plan · Per month · Next bill · To pay; Seats by app. Tab Usage | Change plan or seats |
| Invoices | Bills from CLOR | Invoice · Period · Taxable · GST · Total · Status | Pay |
| Sign-in rules | How people may sign in | Lockout and sessions · Passwords · Who may sign in · Your devices | Save |
| Single sign-on | Company sign-in and directory sync | Methods · Directory sync | Add method |
| Keys & tokens | Machine access | Name · Key · Status · Expires · Last used · Made by | Create API key |
| Audit log | Who did what | When · Who · App · What · Result. Switch: account or company | Export |
| Account | The account itself | Name · Owner | Save |
| Data & closing | Getting data out, and leaving | Export · How long data is kept · Close company | Export |

## 5. How to present each kind of information

| Kind of information | Form | Example |
|---|---|---|
| Things you act on, many of them | Table, one row each, name first | Members, Invoices |
| Something you must do | Action row: tag, title, one line, one button | Top actions |
| One number that matters | Figure: small label over a large number. At most four on a page | Active members |
| Part of a limit | Meter with the numbers in words: "8 of 10 seats" | Seats by app |
| A state | Tag with a word, five tones only | Overdue, Waiting, Active |
| Yes or no across many items | Matrix of ticks and blanks, never colour alone | Role permissions |
| A record of events | Table: When · Who · What | Audit log |
| A change over months | Bar or line chart with a "show as table" switch | Seats used by month |
| Settings | Form in sections, label above field; a switch only when it takes effect at once | Sign-in rules |
| Something dangerous | Last on the page, under its own heading, red word, always confirms | Close company |

**Telling things apart**
- Three levels of text and no more: page title, section heading, label.
- One filled button on a page. Everything else is outlined or a link.
- Colour only in tags and in the app's primary. A red tag always means "needs attention".
- Urgent items first; a count next to every tab that has work in it.
- Empty pages say what will appear and offer the one button that adds it.

**Accessibility**
- Every colour comes with a word. The page must still make sense in grey.
- Text at 4.5:1 contrast; focus ring always visible; everything works by keyboard.
- Tables have real headers so a screen reader can read a cell with its column.
- Every chart has the same data as a table.
- Anything clickable is at least 24px tall, 44px on a phone.
- A page is called exactly what the menu calls it.

## 6. Order of work

| Step | Work | Size | Done |
|---|---|---|---|
| 1 | New menu: 7 modules, renames, the three link-only pages out of the menu | Small | 29 Nov 2026 |
| 2 | Tabs: Invitations into Members, Usage into Plan & seats, Accountants with Support access, the data pages into one | Medium | 30 Nov 2026 |
| 3 | Company profile into the company page | Medium | 30 Nov 2026: a tab of Companies, "This company’s profile"; the company drawer's "Edit company profile" opens it |
| 4 | Audit log and Company activity into one page with a switch | Medium | 30 Nov 2026: tabs Account · This company on Audit log |
| 5 | Roles and Permissions into one editor | Medium | 30 Nov 2026: Roles has tabs Roles · Permissions; the Roles tab lists, makes, renames, copies and deletes; only the Permissions tab edits what a role may do |
| 6 | Home reduced to actions, today, four cards | Medium | 30 Nov 2026: count line, Top actions, Today in your apps, four one-figure cards; the recent activity feed, seats ledger, companies table and help card are gone from Home |
| 7 | Members and Company users into one list | Large: two different back-end lists today | Planned 30 Nov 2026 in `people-merge-plan-2026-11-30.md`: six phases; decisions taken 30 Nov; phase 0 done (Company users is a tab of Members, menu 16 pages) |

**After step 1 the menu is:** Home (Home, Inbox, Support) · Users & access (Members, Roles, Accountants; More:
Company users, Invitations, Support access) · Companies (Companies, Branches, Company profile) · Apps (unchanged) ·
Billing (Plan & seats, Usage, Invoices) · Security (Sign-in rules, Single sign-on, Keys & tokens, Audit log, Company
activity) · Settings (Account settings, Data export; Danger zone: Close company). 23 pages in the menu.

**After step 2 the menu has 19 pages:** Home (Home, Inbox, Support) · Users & access (Members, Roles, Outside
access; More: Company users) · Companies (Companies, Branches, Company profile) · Apps (four) · Billing (Plan & seats,
Invoices) · Security (five) · Settings (Account settings, Data & closing). Four pages are tabs now: Members ›
Invited, Outside access › CLOR support, Plan & seats › Usage, Data & closing › Close company. A tab is still its own
screen with its own address (`invitations`, `supportAccess`, `usage`, `close`); its nav item names its `parent`, the
page head draws the shared title and tab strip (`tabbedPage` in `wsKit.jsx`, `TAB_GROUPS` in the manifest), and the
menu lights the parent's line. The Access overview figures did not move to Members: its count line already carries
them (members, can administer, admins without an authenticator). `Landings.jsx` can go in step 6.

Old addresses keep working: `accessHome` opens Members, `securityHome` opens Sign-in rules, `dataHome` opens Data
export. `apps/admin/src/screens/Landings.jsx` still holds the three removed pages' code; step 2 takes the Access
overview figures from it for the Members count line, then the file goes.

## 7. Still for the owner to decide

1. Merge Company users into Members (step 7)? The biggest gain and the biggest job.
2. Keep a Support page in Admin center, or rely on the Help menu in the top bar alone?
3. Books has its own company profile and users screens. Leave them until its developer agrees?

## Sources

- Microsoft 365 admin center overview: https://learn.microsoft.com/microsoft-365/admin/admin-overview
- Microsoft 365 Health dashboard: https://learn.microsoft.com/microsoft-365/admin/manage/health-dashboard-overview
- Google Workspace Admin console map: https://knowledge.workspace.google.com/admin/getting-started/admin-console-map
- Navigate the Admin console: https://knowledge.workspace.google.com/admin/getting-started/navigate-the-admin-console
- Admin console security menu: https://workspaceupdates.googleblog.com/2021/10/improved-admin-console-security-menu.html
- Data visualization accessibility (Massachusetts): https://www.mass.gov/info-details/data-visualization-accessibility
- Data visualization basics (Minnesota IT): https://mn.gov/mnit/about-mnit/accessibility/data-visualization/basics.jsp
- Tableau accessibility checklist (Ohio State): https://it.osu.edu/data/tableau/tableau-accessibility-checklist
