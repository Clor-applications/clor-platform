---
# gstack: design-md-format=spec
name: CLOR
description: Editorial minimalism. Warm off-white page, white surfaces, hairlines, serif titles over a plain sans, a near-black button for the one action that matters, pale tags for state.
colors:
  ground: "#FBFBFA"        # the page behind everything
  surface: "#FFFFFF"       # top bar, cards, tables, fields, dialogs
  band: "#F7F6F3"          # row hover, keystroke keys, "soon" cards, disabled ground
  selected: "#EFEEEA"      # current place, chosen chip, selected row
  ink: "#111111"
  ink-2: "#37352F"         # secondary text, 12.0:1 on white
  ink-3: "#6F6E69"         # muted text, 5.1:1 on white, 4.9:1 on the ground
  action: "#111111"        # primary button fill
  action-hover: "#333333"
  hairline: "#EAEAEA"      # every divider and card edge
  edge: "#D9D8D4"          # secondary button and chip edge
  edge-field: "#8F8E88"    # field edge, 3.3:1 on white
  danger: "#9F2F2D"        # error text and edge, 7.0:1 on white
  focus: "#111111"
  tag-red: "#FDEBEC"
  tag-red-ink: "#9F2F2D"
  tag-yellow: "#FBF3DB"
  tag-yellow-ink: "#7A5200"
  tag-green: "#EDF3EC"
  tag-green-ink: "#346538"
  tag-blue: "#E1F3FE"
  tag-blue-ink: "#1F6C9F"
  tag-grey: "#F1F0ED"
  tag-grey-ink: "#55534E"
  logo: "#FE6000"          # artwork only, never UI
typography:
  hero:
    fontFamily: Newsreader
    fontWeight: 400
    fontSize: "clamp(2.5rem, 5.6vw, 4.5rem)"
    lineHeight: 1.08
    letterSpacing: "-0.03em"
  title:
    fontFamily: Newsreader
    fontWeight: 400
    fontSize: 44px
    lineHeight: 48px
    letterSpacing: "-0.03em"
  section:
    fontFamily: Geist
    fontWeight: 600
    fontSize: 16px
    lineHeight: 24px
  body:
    fontFamily: Geist
    fontWeight: 400
    fontSize: 14px
    lineHeight: 21px
  lead:
    fontFamily: Geist
    fontWeight: 400
    fontSize: 15px
    lineHeight: 24px
  small:
    fontFamily: Geist
    fontWeight: 400
    fontSize: 13px
    lineHeight: 19.5px
  label:
    fontFamily: Geist
    fontWeight: 500
    fontSize: 12px
    lineHeight: 18px
  tag:
    fontFamily: Geist
    fontWeight: 500
    fontSize: 11px
    letterSpacing: "0.05em"
    textTransform: uppercase
  mono:
    fontFamily: Geist Mono
    fontWeight: 400
    fontSize: 13px
rounded:
  none: 0                 # printed and on-screen documents only
  key: 4px                # keystroke keys
  control: 6px            # buttons, fields, selects, chips with an edge, the current-place fill
  card: 12px              # cards, tables in a card, dialogs, drawers, menus, popovers
  full: 9999px            # tags, avatars, radio dot, switch, clock button
spacing:
  s1: 1px
  s2: 4px
  s3: 8px
  s4: 12px
  s5: 16px
  s6: 20px
  s7: 24px
  s8: 28px
  s9: 32px
  s10: 40px
  s11: 48px
  s12: 56px
  s13: 96px
  s14: 128px
motion:
  press: "transform 0.14s cubic-bezier(0.16, 1, 0.3, 1)"
  fade: "opacity 0.15s"
  tint: "color 0.15s, background 0.15s"
  reveal: "clip-path 0.2s cubic-bezier(0.25, 0, 0, 1)"
  enter: "opacity 0.6s cubic-bezier(0.16, 1, 0.3, 1), transform 0.6s cubic-bezier(0.16, 1, 0.3, 1)"   # clor.in only
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.surface}"
    hoverBackground: "{colors.action-hover}"
    rounded: "{rounded.control}"
    height: 36px
    heightPhone: 48px
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    borderColor: "{colors.edge}"
    rounded: "{rounded.control}"
    height: 36px
  button-ghost:
    backgroundColor: transparent
    hoverBackground: "{colors.band}"
    rounded: "{rounded.control}"
    height: 36px
  button-danger:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.danger}"
    borderColor: "{colors.edge}"
    rounded: "{rounded.control}"
    height: 36px
  input:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.edge-field}"
    focusBorder: "{colors.ink}"
    rounded: "{rounded.control}"
    height: 36px
  table-head:
    height: 40px
    backgroundColor: transparent
    borderColor: "{colors.hairline}"
  table-row:
    height: 56px
    borderColor: "{colors.hairline}"
  status-tag:
    rounded: "{rounded.full}"
    height: 22px
  card:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.hairline}"
    rounded: "{rounded.card}"
    padding: 28px
  dialog:
    width: 440px
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.hairline}"
    rounded: "{rounded.card}"
  drawer:
    width: 480px
    borderColor: "{colors.hairline}"
---

# CLOR

Approved preview: https://claude.ai/artifact/9LhdMTXkrJipiMakrbutJg, the four boards titled "Minimalist"
(clor.in home, Admin center Home, People Employees, Payroll pay runs). Where this file is silent, those boards decide.

**Editorial minimalism (owner, 29 Nov 2026).** The owner did not like the look of clor.in, Admin center, People and
Payroll. A Swiss industrial print direction was adopted from boards and stopped the same day once it was seen on
the running app (kept on the local branch `claude/swiss-print-parked`, not for merge). The owner then saw the
minimalist boards, tried the look on the running People app and said "Yes, adopt it". This file replaces the
Motion kit (24 Nov), ink primary (25 Nov), the blue primary that had reached the code, the per-app hue families,
TASA Orbiter and Inter, on **every surface: clor.in, Admin center, Ops, Console, People, Payroll, Attendance and
Books**. The code moves through the PRs under Migration.

**Books:** belongs to another developer. Agree with them before a Books PR lands.

## Overview

**Product context:** Indian HR, payroll, attendance, accounting and company administration, sold mostly through CAs
to growing and medium companies, alongside Keka, greytHR and Zoho. Dense data used all day at a desk; employees also
use self-service on phones.

**Character:** a well-set document. A warm off-white page, white sheets on it, hairlines, generous margins. Titles
are a quiet serif; everything you work with is a plain sans. Colour is scarce: a near-black button for the one
action that matters, and pale tags that say a state in a word.

**Memorable thing:** obviously accurate. Trust is the product.

**Key characteristics:**
- The page is `#FBFBFA`; the top bar, cards, tables and fields are white. Each app has one primary colour for its
  button and for what is chosen; grounds never take it.
- Serif (Newsreader) for an app's page title and a key figure. Sans (Geist) for everything else.
- Hairlines `#EAEAEA` do the dividing. The page is flat; only floating layers cast a very soft shadow.
- Soft corners: 6px on controls, 12px on cards and floating layers, pills for tags. Documents stay square.
- Wide margins and a held content width: space is what makes a dense table calm.
- Money is the loudest thing on a money page: tabular, right aligned, the total in 600.

## Colors

**Admin Centre is graphite and Ember (owner, 1 Dec 2026).** The owner picked it from a page-by-page proposal
(primary button option A). It replaces the cyan, Black Forest, olive and warm-grey Admin palette of 30 Nov–1 Dec.
Its full palette is under "Admin Centre: graphite and Ember" below; the other apps keep this section.

No colour outside the palette above. No gradients, no neon, no coloured section grounds. The logo orange `#FE6000`
is artwork, not a UI colour.

| Token | Value | Contrast on white | Jobs |
|---|---|---|---|
| ground | `#FBFBFA` | — | The page |
| surface | `#FFFFFF` | — | Top bar, cards, tables, fields, dialogs, menus |
| band | `#F7F6F3` | — | Row and menu hover, keystroke keys, disabled ground, "soon" cards |
| selected | `#EFEEEA` | — | Current place in the rail or top bar, chosen chip, selected row |
| ink | `#111111` | 18.9:1 | Text. The primary where an app has none of its own (see below) |
| ink-2 | `#37352F` | 12.0:1 | Secondary text, table cells that are not the row's name |
| ink-3 | `#6F6E69` | 5.1:1 | Muted text: captions, column heads, help, counts |
| hairline | `#EAEAEA` | — | Dividers, card and table edges |
| edge | `#D9D8D4` | — | Secondary button and chip edge |
| edge-field | `#8F8E88` | 3.3:1 | Field edge, so a field is found without its label |
| danger | `#9F2F2D` | 7.0:1 | Error text and field edge, danger button word, an amount that must be paid |

**Tags carry status colour.** Pale ground, darker word of the same hue, always a word:

| Tone | Ground / word | Means |
|---|---|---|
| red | `#FDEBEC` / `#9F2F2D` | Needs attention: overdue, urgent, failed, missing, suspended |
| yellow | `#FBF3DB` / `#7A5200` | Waiting: pending, on notice, draft awaiting someone |
| green | `#EDF3EC` / `#346538` | Done or in good standing: active, paid, posted, approved |
| blue | `#E1F3FE` / `#1F6C9F` | In progress or informational: in review, calculated, scheduled |
| grey | `#F1F0ED` / `#55534E` | Neutral: soon, archived, cancelled, a category |

The pale grounds are for tags, a count badge and a small icon ground. Never for a card, a section, a row or a
button. Charts can use these inks and muted category colours with labels.

**One primary per app (owner, 29 Nov 2026).** Each app has its own muted primary. It fills the primary button and
marks the open tab, the current place, a checked box, a meter's fill and the focus ring. Nothing else takes it:
grounds, cards, text and links stay neutral, and tags keep their five tones.

| App | Primary | Hover | Selected fill | Button text contrast |
|---|---|---|---|---|
| Admin center | Ember `#CD450C` | `#A93A0D` | `#FFF4ED` | 4.7:1 |
| People | plum `#7A3E86` | `#622E6E` | `#F6EFF8` | 7.3:1 |
| Payroll | pine `#2F6B4F` | `#24563E` | `#EAF3EE` | 6.3:1 |
| Attendance | umber `#8A5A00` | `#704800` | `#F9F2E2` | 5.9:1 |
| Ops | teal `#1F6F78` | `#165860` | `#E6F2F3` | 5.8:1 |
| Console, clor.in, sign-in pages | ink `#111111` | `#333333` | `#EFEEEA` | 18.9:1 |

### Admin Centre: graphite and Ember

Graphite chrome, pure white page (`#FFFFFF`) with outlined work panels, orange for action. Code: the last block of `packages/ui/src/motion.css`.

| Graphite | Value | Job |
|---|---|---|
| 950 | `#111317` | Deep graphite |
| 900 | `#1B1E23` | Top bar, text and figures (16.7:1) |
| 800 | `#2A2E35` | Search field and hover on the top bar |
| 700 | `#3B4048` | Edges on the top bar, second chart series |
| 600 | `#525862` | Secondary text (7.2:1) |
| 500 | `#6B717B` | Muted text, captions, column heads (4.9:1) |
| 400 / 300 | `#9AA0A8` / `#C5C9CF` | Icons on the top bar, quiet chart series |
| 200 | `#DFE2E6` | Secondary button and chip edge |
| 150 | `#E8EAED` | Hairlines |
| 100 | `#F1F2F4` | Hover |
| 50 | `#F6F7F8` | First rail and inset card surfaces |

| Orange | Value | Job |
|---|---|---|
| 50 | `#FFF4ED` | The open place in the rails, a chosen chip, the next setup step |
| 100 / 200 | `#FFE6D5` / `#FFC9A8` | Edge of the open place and of a chosen chip |
| 500 | `#E8590C` | Focus ring, chart values and meters (3.6:1, not for words) |
| 600 | `#CD450C` | **Ember**: the primary button, white words 4.7:1 |
| 700 | `#A93A0D` | Selected labels and primary hover (6.4:1) |
| 800 | `#933010` | Primary pressed |

States always carry a word: green `#16794A` on `#E7F5EE` (dot `#1F8A5B`), amber `#8A5A00` on `#FDF3DC` (dot
`#B57B00`), red `#B42318` on `#FDECEA` (dot `#D64545`), blue `#1D5FAE` on `#E8F0FB` (dot `#2B6CB0`), grey `#4A515B` on
`#F1F2F4`. Field edge `#8E949D`. Chart order: orange-500, graphite-700, green, amber, blue, then graphite-300.

Text links use blue `#1D5FAE` and darken to `#15447E` on hover.

The app switcher names Admin Centre. The top bar is graphite-900 with the standalone reverse CLOR logo (`docs/brand/clor-logo-light.svg`, `ClorLogo tone="light"`),
near-white labels and icons, and a graphite-800 search field edged in light grey. On Home, Invite people and How this works share a row. Below it the two rails stay as they are: the 80px first rail on
graphite-50 with labels under 24px Books navigation icons, and the white second rail. The open place is
orange-50 with an orange-100 edge and orange-700 words. Controls are 36px with 8px corners; cards 12px.

Admin Home uses a pale blue to white fade behind its illustrated welcome card. The first row pairs it with the sign-in trend and a setup gauge where the viewer has access. Four compact KPI cards follow, then the work queue and members by company. The page background stays pure white.

Reference boards: the private Admin Centre canvas (1 Dec 2026), every Admin page with its cards, buttons and colours.

Books keeps its own action colour until its developer agrees. No purple, violet or neon; a new app takes a muted hue
at 4.5:1 or better with white that is not already used. Code: `--act`, `--act-hover`, `--tint` per `data-app` in
`packages/ui/src/motion.css`.

**Links** are ink with an underline (offset 3px); hover turns them ink-3. Admin Centre uses blue links as specified above.

**Light only.** No dark theme.

## Typography

**Newsreader** (serif, 400) for titles. **Geist** (400, 500, 600) for the interface. **Geist Mono** for identifiers
and keystroke keys only: GSTIN, PAN, IFSC, UAN, account, employee, invoice, voucher and pay run numbers, HSN, device
IDs, release tags, API keys. All three self-hosted.

| Token | Face, size / line | Use |
|---|---|---|
| hero | Geist 600 on clor.in (see clor.in) | The marketing site's hero and section statements |
| title | Newsreader 400, 44 / 48, −0.03em | The one title of an app page; a key figure in a card; a product name on clor.in at 28px |
| section | Geist 600, 16 / 24 | Section heads in apps, card titles, dialog titles |
| figure-sm | Geist 600, 28 / 32, tabular | A figure in a row of figures on a Home page, where the 44px serif is too large |
| lead | Geist 400, 15 / 24 | The count line, one lead paragraph, a row title (500) |
| body | Geist 400, 14 / 21 | Table cells, fields, buttons (500), menus, tabs, rail |
| small | Geist 400, 13 / 19.5 | Sub-lines, captions, definition rows, pagination |
| label | Geist 500, 12 / 18 | Field labels, column heads, help and error text (400) |
| tag | Geist 500, 11px, +0.05em, uppercase | Tags and rail group headings. Nothing else is uppercase |
| mono | Geist Mono 400, 13px (12 under a name) | Identifiers, keystroke keys |

- Three weights: 400, 500 for emphasis and control words, 600 for section heads and totals. No 700 or heavier.
- Sentence case everywhere except tags and rail group headings.
- Money: Geist, tabular figures, right aligned, ₹ first, Indian grouping (₹11,02,340). Never mono. A single key
  figure in a card may be the serif title face. Two decimals on documents and ledgers. Zero in a table is `—`.
- Dates in words: `30 Nov 2026`. Never ISO in the interface.
- Body is never centred.

## Layout

- **Spacing:** 4px grid. Everyday gaps: 4, 8, 12, 16, 24, 32, 40, 48, 56. Section gaps on clor.in: 96 and 128.
- **Content width:** app pages hold their content to 1080px (1120px for a page without a rail), centred in the
  work area with a 24px gutter (16 on phones) and 48px above the title. clor.in holds prose to 880px and grids to
  1120px. Admin center page headers and data layouts fill the workspace between its gutters.
- **Top bar:** 56px, white, one hairline under it: CLOR wordmark with the app’s name in small type underneath, search (a band-coloured
  field with a `⌘K` key), company, Help, account avatar.
- **Navigation:** an app with more than six places keeps a left rail on the ground, one hairline on its right:
  places as plain words, the open place on a `selected` fill with 6px corners and 500 weight; under them the open
  place's pages in groups headed by a tag-style label. An app with six places or fewer (Payroll) puts them in the
  top bar the same way, and the open place's pages as a quiet row of links above the title. Below 860px the rail
  becomes a 56px bottom tab bar.
- **Page header:** the title (44/48 serif), the **count line** under it in `lead` ("38 working now · 2 on leave
  today · 1 joining"; the first clause 600; zero clauses dropped; action clauses are links), one primary button at
  the right with secondaries to its left. A caption line (company, role, period) may sit above the title in small
  ink-3.
- **Lists:** a table sits in a white card (12px corners, hairline) or, on a page with one list and no rail, straight
  on the ground under hairlines. Tabs above it; search and filters between the tabs and the table. Pages of 25, 50
  or 100.
- **Level rows, no holes (owner, 29 Nov 2026):** cards in one row share one height (`align-items: stretch`). A card
  alone in a row spans the row. A short side column beside a long one is sticky, so it follows the scroll instead
  of leaving an empty column. A page with only a few lines is held to the content width, not stretched.
- **Cards:** white, hairline, 12px corners, 28px padding (32 on overview hero cards), 16px between cards. Grids are
  asymmetric where the content is (a wide hero card beside a narrow summary), equal where the items are equal. No
  card inside a card.
- **Forms:** two columns up to 720px, one on phones. Sections are a `section` heading over a hairline.
- **Phone (375):** controls and rows 48px; tables with more than three columns scroll in their own box or become
  two-line entries; rail and toolbars stack.

## Elevation & Depth

The page is flat: cards, tables and figures have a hairline and no shadow. Menus, popovers, dialogs and drawers
float with a hairline and one very soft shadow (`0 8px 24px rgb(17 17 17 / .05)`). Buttons cast none. The dialog
scrim is ink at 24%. A document (payslip, invoice, offer) is the one in-page object with a 1px ink box.

## Shapes

**6px** on buttons, fields, selects, edged chips and the current-place fill. **12px** on cards, dialogs, drawers,
menus and popovers. **Full** on tags, avatars, the switch, the radio dot and the attendance clock-in button. **4px**
on keystroke keys. Never a pill on a button or a card. **Documents stay square.**

## Motion

| Token | Value | Used for |
|---|---|---|
| press | `transform 0.14s cubic-bezier(0.16, 1, 0.3, 1)` | Button press (scale .98), switch thumb |
| fade | `opacity 0.15s` | Scrim, tooltip, dialog |
| tint | `color 0.15s, background 0.15s` | Hover fills, row hover, link colour |
| reveal | `clip-path 0.2s cubic-bezier(0.25, 0, 0, 1)` | Menu and popover open, drawer |
| enter | opacity and 12px rise over 0.6s | clor.in blocks as they scroll into view, once, by `IntersectionObserver`; grid items 80ms apart |

- In the apps nothing animates on scroll and figures never animate.
- The only loops are the spinner and the skeleton pulse.
- Everything stops under `prefers-reduced-motion`.

## Components

Every component defines default, hover, focus-visible, active, disabled, loading and error, and handles empty,
overflow, truncation and maximum content (₹99,99,99,999.00; a 60-character name).

### Shell and navigation
- **App bar and places:** as Layout. Open place 500 ink on the `selected` fill; `nav aria-label="Places"`,
  `aria-current="page"`.
- **Tabs:** body size; open tab 500 ink with a 2px ink underline, the others ink-3. A count follows the word in mono; a count that needs action sits in a red tag. Arrow keys, Home, End,
  roving tabindex; `tablist / tab / tabpanel`. Overflow scrolls sideways inside the strip.
- **Command palette:** ⌘K; dialog with a 48px search and a listbox; recent items first; `combobox` + `listbox`.
- **Back link and breadcrumb:** back link one level up from a record; breadcrumb only in settings trees deeper
  than two levels.

### Actions
- **Button:** 36px (48 on phones; 32px small inside table rows and toolbars), 6px corners, padding 16, body
  500, a 16px icon plus a word (icon-only buttons are 36×36 with `aria-label`). Primary ink, no shadow, hover `#333333`. Secondary white with a 1px edge, hover band. Ghost borderless,
  hover band. Danger red word on white with the same light edge, hover fills red, always confirms first.
  Press scales to .98. Disabled 45% opacity with the reason in `title` or help. Loading: a spinner replaces
  the icon, width held, `aria-busy`. Done: a tick and the past-tense word ("Saved") for about 1.5s, announced,
  then back to default. Expanded (a button that opens a menu, popover or section): band ground and the
  chevron turned up (press) while open, `aria-expanded="true"`. Cooldown (Resend code, Send reminder, Resend
  invite): disabled, the wait said once in the label ("Resend in 30s"), no ticking count (figures never animate);
  when the wait ends the label returns ("Resend code"), announced. Errors show on the field and in the error
  summary, never on the button. Not used: hold-to-confirm, drag and in-button progress fills (use the meter). One
  primary per screen. Buttons name verb and object ("Approve leave").
- **Approve / reject:** tick and cross 32×32 buttons (every app, Books included). Tick hover fills ink; cross
  hover turns danger. Approve acts at once with an Undo toast; reject opens a reason drawer.
- **Menu:** hairline and soft shadow, 12px corners, reveal; items 32px body; danger item last after a hairline. Arrow keys, Enter, Esc
  returns focus, type-ahead; `menu / menuitem`, trigger `aria-haspopup aria-expanded`.
- **Link:** ink, underlined, offset 3px; hover ink-3. Links go somewhere; buttons do something.

### Inputs
- **Text field:** 36px, 6px corners, white, 1px edge-field border, hover ink-2, focus ink border plus focus ring; label (12/500) above;
  help or error (12/400) below. Error: danger border and a message that says what is wrong and how to fix it ("A PAN
  has 10 characters. This one has 8."). Disabled: band ground, hairline border. Every free-text field suggests
  matching existing values. `aria-invalid`, `aria-describedby`.
- **Money:** ₹ prefix block on band, right aligned tabular, Indian grouping on blur.
- **Identifier:** Geist Mono, uppercase as typed, length counter (GSTIN 15, PAN 10, IFSC 11, UAN 12).
- **Phone:** +91 prefix block, `inputmode="tel"`. **Password:** show/hide ghost button, caps-lock warning.
- **Textarea:** 80px minimum, grows; count shown near the limit.
- **Select:** five or more options get a search box; opens with reveal; empty search offers "Add …" when allowed.
  `combobox` + `listbox`.
- **Checkbox and radio:** 16px; checked fills ink; mixed state on select-all.
- **Switch:** 32×18 pill track, thumb slides (press); only where the change takes effect at once. In a form with
  Save, use a checkbox. `role="switch" aria-checked`.
- **Date, range, week:** typed or picked, shown in words; range presets first (This month, Last month, This
  quarter, This financial year); holidays marked in the calendar.
- **File drop:** dashed ink-2 border; hover ink border on band; lists file, size, remove.
- **One-time code:** six 40×48 Geist Mono cells, paste fills all, auto-advance, `autocomplete="one-time-code"`.

### Data display
- **Table:** head 40px label (12/500) ink-3 on white over a hairline; rows 56px on hairlines; a name is 500 with
  its ID in mono under it; other cells ink-2; hover band (tint); money right aligned, net or total 600; total row over an ink rule. Checkbox column for selection; rows open
  on Enter; sortable heads are buttons with `aria-sort`. Row actions on hover, a trailing ⋯ menu on touch.
- **Status tag:** 22px, pill, the `tag` type, tones as under Colors, no dot. Only on exception rows (waiting, failed, missing,
  overdue); exceptions sort first. Lists of people keep "Active". Filters and exports offer every status.
- **Filter chips:** 32px, 6px corners, 1px edge, word plus a mono count; chosen chip on the `selected` fill with an ink edge; `aria-pressed`.
- **Column filter:** popover under a head: values with counts, date range, amount range.
- **Bulk bar:** ink bar at the list top when rows are picked: "4 picked · Approve 4 · Export · Clear".
- **Pagination:** "1–25 of 142" plus Previous (ghost) and Next (secondary).
- **Figure:** small ink-3 label over a 44/48 serif tabular value, in a card, with definition rows (small, hairline over each) under it.
- **Meter:** 8px rounded bar on hairline, ink fill, danger past the limit, with the amount in words.
- **Avatar:** 32px (48 on a profile header), round, initials (11/600) on band with a hairline. One look for everyone; no colour per person.
- **Timeline:** 8px round ink dots on a hairline; who, what and when in words.
- **Data visuals:** use bars for comparisons and rankings, lines for change over time, and donuts for groups
  that add up to one total. A team-by-day heatmap shows patterns across groups. A meter or a progress ring
  shows work against a known target.
- **Donut:** show the total in the centre and label each part with its exact value. Add percentages for
  composition. Show up to five slices and group smaller categories into a labelled remainder. Use the shared
  `PartsRing` in `packages/ui/src/components/ui/FigureViews.jsx`. Show signed figures or overlapping groups
  in a table or bar chart where their meaning stays clear.
- **Chart detail:** use ink axes, hairline grids, and muted labels. Keep the numbers available in a labelled
  legend or a data table. Use `LineChart` and `BarChart` from `packages/ui/src/components/charts/kit` for
  trends and comparisons. Keep the shapes flat and figures still.

### Overlays
- **Dialog:** 440px, 12px corners, hairline and soft shadow, 24px padding; title asks the question with its object ("Approve leave for Rohan
  Deshpande?"); one line says what changes; buttons right, action last, named by its verb. Rises 8px (press) and
  fades. Focus trapped, Esc closes, focus returns. `role="dialog" aria-modal="true"`.
- **Drawer:** 480px (full width on phones), left hairline and soft shadow, wipes in from the right (reveal); sticky footer
  actions; closing with changes asks to discard.
- **Popover:** like the menu. **Tooltip:** ink ground, white label type, on hover and focus; never the only copy of
  anything. **Toast:** ink bar bottom centre, wipes up (reveal), says what happened ("Leave approved"), Undo for 6s,
  `role="status"`.

### Feedback
- **Notice:** a white card with a tag in front of the text: info (blue tag), warning (yellow tag), problem (red tag and
  danger text, `role="alert"`). No left rule, no tinted ground. Merge several into one list rather than stacking.
- **Empty state** — Use a small decorative scene on full-page lists. For a first visit, show one way to add a record
  when permitted. When a filter hides everything, offer Clear filters. Keep the action outside wide tables.
- **Loading** — Match the rows or cards the user will see. Pulse placeholders as one group and respect reduced motion.
  Announce the wait once. Keep the last good data visible during a refresh.
- **Error** — Give a full-page failure an illustration and a recovery action. Keep inline feedback compact.
- **Error summary:** on submit, a problem notice listing each error as a link to its field; focus moves to it.
- **Progress:** meter plus "Imported 120 of 400 rows" and Cancel, for imports and pay runs.

### Documents and flows
- **Document sheet:** payslip, invoice, offer letter, settlement. 1px ink box, header over an ink rule, mono
  identifiers, tabular money, bold total. Prints black on white, A4, 16mm margins, "page x of y" footer.
- **Stepper:** steps as 2px rules across the top: done ink, current ink and 600, later hairline. A done step
  links back. `ol` with `aria-current="step"`.

## clor.in

The marketing site sells; the apps work. Since 6 Dec 2026 clor.in is a futuristic, interactive 3D site (owner's
direction); it no longer shares the apps' off-white ground, ink button or serif. The apps are not affected.

- **Ground:** every page opens on a dark graphite hero (`#0D1016`, panels `#151B25`, lines `#2A3445`); the rest of
  the page is light (`#F3F6FB`) with white surfaces. The closing call on Home is dark again.
- **Colour:** blue (`#4D8DFF`, deep `#1F4FD1`) and the logo orange (`#FF5400`) on graphite. Orange is the primary
  button and the core of the 3D scene; blue marks links, light and what is chosen. Each product keeps one accent
  for its panel and stage (Books blue, People magenta, Attendance amber, Payroll cyan).
- **Type:** Rajdhani 600/700 for headings, Geist for text. Sentence case. Money stays tabular Geist.
- **Heroes (owner, 7 Dec 2026):** Home's hero is a night picture of a corporate tower that drifts slowly, with
  rising motes of light and a sweep of light (`components/TowerMotion.jsx`), and white work cards that pop up in
  turn for each product (`components/WorkCards.jsx`, `HeroWork.jsx`). Each product page uses the same white
  pop-up cards over its own photograph (`public/space/hero-<product>.webp`). The Security page opens on a photograph the same way, as does the accounting firms page (`PAGE_PHOTOS` in `App.jsx`). Other pages keep the Earth at night
  as a quiet backdrop (`components/earth-scene.js`, three.js). The hero cards are settled: do not change them
  without the owner.
- **Sections below the hero (owner, 7 Dec 2026):** every section shows its story with moving pieces of product
  screen built in code (`components/ScreenPieces.jsx`): windows with tables, checklists, documents, a phone, a
  chart, and chips joined to a hub by wires a dot travels. They sit on saturated colour panels lit from the
  corners, beside a tinted card of words, or rise from the bottom of a tinted tile. Each panel, tile and card in
  a set takes the next colour (the product's own, then violet, green, orange, blue, pink). Product pages use
  `components/ProductStory.jsx`; other pages use `ScreenBand` and the shared card colours at the end of
  `futuristic.css`. Labels are the page's own words; names, dates and amounts are example data of the kind Home
  shows (Mehta Interiors, INV-0412), never a customer and never a claim. Nothing sits still: rows light in turn,
  ticks land, a light lifts each card. Rejected on the way: flat white cards, 3D stages with photographs,
  vector illustrations, grey skeleton screens on pale panels, a dark tilted workflow band.
- **Pictures:** hero photographs are real, free photographs (Unsplash licence) of people at work with the kind
  of task the product does; no currency pictures, no glassy or AI-made look beyond the tower picture the owner
  kept. Stock people are mood only: never shown as CLOR's team or a customer. No invented customers, logos,
  quotes or figures.
- **Copy:** forward-looking voice in headings; every fact, price, name and claim stays as it was.
- **Motion:** every section moves on its own; the Earth backdrop leans to the pointer and turns slowly. three.js loads
  after the words are on screen; without WebGL the hero keeps a still backdrop. Under `prefers-reduced-motion` the
  scene draws one still frame and nothing moves. The scene pauses off screen and in a hidden tab.
- **Nav:** dark glass bar, light CLOR logo, orange Sign up.
- No meta-labels ("Section 01"), no badges or figures in the hero, no more than two buttons side by side.
- **Chat (owner, 7 Dec 2026):** not a plain pop-up card and not a smiley (both rejected); design C "soft white"
  picked from three. A panda doll drawn in code (never an emoji or a picture) is the button at the bottom right of
  every page, with "Ask CLOR" in a white speech tag. Open, it peeks over the top of a white panel (16px corners) and
  waves a paw; the head is warm peach (`#FFF4EC`) with a Geist 600 title. Visitor's words on ink, answers on pale
  blue, pill message box, next steps as stacked full-width buttons (orange Start free trial, white Request a demo).
  Motion: the panel springs from the button, messages and buttons rise in, typing dots bounce, the panda blinks,
  tilts while thinking, hops when details are sent, shakes when it cannot answer. Reduced motion stops all of it.
  Full screen on phones. `components/Chat.jsx`, `styles/chat.css`.
- Code: `website/src/styles/futuristic.css` (loads last, classes prefixed `nx-`), `components/WorkCards.jsx`,
  `ScreenPieces.jsx`, `ProductStory.jsx`, `WorkStage.jsx`; the dark hero and backdrop are applied to inner pages by `useHeroBackdrop` in
  `App.jsx`.

## Components per app

The full list with specimens is on the live kit page. In short:

- **clor.in:** see the clor.in section for the home page; inner pages: site nav with products mega panel, product window, feature row,
  steps, plan card (recommended plan gets the ink button; the others get secondary), monthly/yearly toggle, comparison table, quote,
  FAQ accordion (reveal), demo form, closing band, footer.
- **Admin center:** at-a-glance card, top actions list, setup checklist, app tile, seat meter row, member row,
  invite form, permission matrix, location access table, plan change summary, invoice list and sheet, audit trail,
  security switches, device row, support access grant.
- **Ops:** customer header, switch board (reason required), reason drawer, approval queue (two-person rule), ticket
  thread with internal notes on band, saved reply picker, health row, pricing editor, trial row, deal board,
  alert feed, staff roles.
- **Console:** code sign-in, authenticator enrol, guard re-ask before risky actions, release row (promote / roll
  back with reason), pull row, confirm-with-reason dialog, member row, audit table. Console is a separate bundle: it
  takes the same tokens file, not the app components.
- **People:** Home act-in-place card with Undo, Home pay-run status (the last three runs: month, state as a word,
  total in ₹, links to the run; hidden to people without payroll access), overview attendance trend (a monthly
  attendance-rate bar chart, current month in ink, data-table toggle), Home headcount by department, Home
  celebrations (birthdays and work anniversaries in the next 30 days, three rows, people who opted out left out),
  directory row, profile header, field group with edit drawer, add employee wizard, import wizard, org chart node,
  approvals inbox, audience picker, goal row, review form, candidate board, interview slot picker, offer sheet,
  helpdesk thread, policy reader.
- **Payroll:** pay run stepper, run guards, run total, pay calendar strip, salary structure editor (formula in mono,
  live sample), component row, payslip, statutory dues table, tax declaration form, settlement sheet, bank change
  approval, loan schedule, ledger mapping.
- **Attendance:** clock-in button (160px round), day register, month grid (letters P/A/L/W/H, not colour alone),
  roster grid, week bars, punch evidence, geofence editor, device health row, unmatched punch matcher, month close,
  leave balance, phone tab bar.
- **Books:** voucher form with line-item grid, document number field, party picker, tax split row, knock-off table,
  outstanding bills dialog, bank reconciliation pair, ledger statement, invoice print, e-way bill form, report grid,
  import center.

## Reference products (People)

Take **structure, flow and features** only; never colours, fonts or grounds. Where a reference
disagrees with this file, this file wins.

| People area | Study first |
|---|---|
| Home (HR dashboard) | HiBob, Factorial |
| Employee directory | Rippling, BambooHR |
| Employee profile | HiBob, BambooHR |
| Attendance and shifts | Keka, Darwinbox |
| Leave | Keka, Factorial |
| Recruitment and onboarding | Personio, Rippling |
| Performance and goals | HiBob, Darwinbox |
| Organization structure | HiBob, Darwinbox |
| Policies and workflows | Zoho People, Rippling |
| Reports and analytics | Darwinbox, HiBob |
| Tables, filters, forms | Linear, Rippling |
| Settings, permissions, audit | Rippling, Zoho People |

## Design laws

Twenty laws of UX, each tied to the rule in this file that carries it out (owner, 25 Nov 2026). Use them to check a
screen in review. Where a law and a rule seem to disagree, the rule wins. Laws marked **new** add a rule.

| Law | How CLOR carries it out |
|---|---|
| Aesthetic-usability effect | Precision is the look: a flat page, white sheets, hairlines, aligned figures. Not a licence to decorate. |
| Law of proximity | 4px grid; a label sits 4px from its field, 24px between groups; form sections are a heading over a hairline. |
| Von Restorff effect | The ink button marks the one action that matters; a quiet grey fill marks what is chosen; tags carry status colour and charts label their series. |
| Zeigarnik effect | **new.** Unfinished work is shown where it was left: a draft employee, a pay run halfway through, an import stopped. Home and the list show one "Continue …" row with the step it stopped at ("Pay run for Nov · step 3 of 5 · Continue"). Never nag with badges. |
| Tesler's law | **new.** The system takes the complexity the user would otherwise carry: tax splits, state codes from a GSTIN, pro-rata, holidays, PF and ESI ceilings are worked out, not typed. Show the working on request, never ask for it. |
| Law of Prägnanz | One serif, one sans, three weights, two radii, a flat page: each screen reads as a few simple blocks. |
| Serial position effect | **new.** In menus, tabs and lists of actions, the most used item goes first and the danger or exit item last. Home is always the first place; the account menu ends with Sign out. |
| Progressive disclosure | **new.** Forms show what most people fill; rarely used fields sit under one "More details" toggle or in a drawer. Settings deeper than two levels get a breadcrumb. Never hide a required field. |
| Law of common region | A boundary means "these belong together": the 1px ink box only on documents and floating layers; no card inside a card, no box around a list. |
| Goal-gradient effect | **new.** Every multi-step job shows how far along it is: stepper for flows, "4 of 7 done" on setup checklists, "Imported 120 of 400 rows" on progress. Done steps are counted from the start, never reset. |
| Law of similarity | Same thing, same look everywhere: one ink primary, one selection fill, five tag tones, one button set in every app. |
| Recognition over recall | Every text field suggests existing values; ⌘K shows recent items first; dates in words; pickers over typed codes. |
| Pareto principle | The count line and exceptions-first sorting put the 20% that needs attention at the top. |
| Occam's razor | When two layouts work, pick the one with fewer parts. Remove before adding. |
| Parkinson's law | **new.** Long jobs say how long they take before they start ("About 2 minutes for 142 people") and setup tasks may carry a due date. No countdowns or false urgency. |
| Uniform connectedness | Lines tie related things: stepper rules, timeline hairline, the bulk bar over the picked rows. |
| Paradox of the active user | People skip instructions, so the screen teaches: errors say how to fix, empty states have one button, defaults are sensible. No tours that must be read first. |
| Cognitive load | One primary per screen, search at five or more options, two-line rows on phones, at most four figures in a Home or summary band. |
| Default effect | Defaults are the safe, common choice: this month, this financial year, the company's main branch. Never default to a destructive or paid option. |
| Peak-end rule | **new.** A finished job ends on a summary, not a blank list: pay run, month close, import, onboarding and approvals inbox end with one line of what was done in figures ("Nov pay run done · 142 paid · ₹38,40,000.00"), revealed once with the reveal motion, plus the next useful link. No confetti or looping animation; figures never animate. Errors at the end keep the last good data and offer Retry. |

## Accessibility

- Text 4.5:1; controls, borders that identify a control, and focus 3:1 (WCAG 2.2 AA).
- Focus always visible: 2px solid outline in the app's primary, 2px offset.
- Every control works by keyboard alone; every icon-only button has a label.
- Touch targets 48px on phones.
- State is never colour alone: tags carry words, calendar cells carry letters.

## Do's and Don'ts

- Do: one serif title and one primary action per screen.
- Do: write totals as a count line and drop the zero clauses.
- Do: right-align every amount in tabular figures with ₹ in front.
- Do: give the page room: held content width, 48px above the title, 28px inside a card.
- Do: name each page exactly as the menu names it.
- Don't: use a colour outside the palette, a gradient, or a coloured ground on a section, card or row.
- Don't: use a radius other than 4, 6, 12 or full, a pill on a button or card, or round a document.
- Don't: put a shadow on anything that does not float.
- Don't: use the serif below 28px, in a control, in a table or for a section head.
- Don't: use 700, uppercase outside tags and rail group headings, or mono for money or prose.
- Don't: use emoji in copy, or grey out the navigation icons.
- Don't: put a card inside a card.
- Don't: ship a component without hover, focus-visible and disabled states.
- Don't: greet by time of day, or show raw codes (APP_NOT_SUBSCRIBED) or ISO dates.

## Definition of Done (per component)

- Default state renders in a smoke test.
- Hover, focus-visible, active, disabled, loading and error each checked in the browser.
- No raw values: every colour, size, gap and timing is a token from this file.
- Works by keyboard alone.
- No critical axe violations.
- Checked at 375px and 1440px.
- Empty, overflow and maximum content shown.
- Purpose, when to use and when not to use written down, with at least one anti-pattern.

## Migration

Move the code in this order, one PR each, checked in the browser, updating the tests that pin old values
(`test/motion-kit.test.js`, `test/design-rules.test.js`, `test/ui-rules.test.js`, `test/palette.test.js`) in the
same PR:

1. **Tokens and shared controls** in `packages/ui/src/motion.css` for People, Admin center, Payroll, Attendance
   and Ops: palette, fonts, radii, buttons, fields, tabs, tags, table, avatars.
2. **Shell:** white 56px top bar with the `⌘K` key, the word rail with the `selected` fill, held content width.
3. **clor.in:** the home page (done), then the inner pages to the clor.in rules.
4. **Admin center Home**, **People Home**, **Payroll Overview and Pay runs** to their boards (cards with serif
   figures and definition rows; action rows with tags).
5. Remaining pages per app: Admin center, People, Payroll, Attendance, Ops, Console.
6. **Icons:** Admin Centre, Ops, People, Attendance and Payroll use the Books illustration sheet for destinations and dashboard shortcuts. Specialist destinations use the filled Phosphor symbols also used by Books. Toolbar controls and arrows use Books’ Lucide outlines. Use 24px for primary destinations, 20px for standard actions and the inline control size for compact buttons. Preserve the colours of the Books artwork. Other products retain their existing icons.
7. Books, after agreeing with its developer.
8. Delete the old layers (`picks.css`, `legibility.css`, `rnd.css` colours, `darwin.css`) once every app has moved.

**Progress.**

| Step | Done | Notes |
|---|---|---|
| 1 Tokens and shared controls | 29 Nov 2026 | People, Admin center, Payroll, Attendance, Ops. Books and Projects keep the blue action |
| 3 clor.in | home 29 Nov 2026 | `Landing.jsx`; inner pages, site nav and footer still old |

## Decisions Log

| Date | Decision | Rationale |
|---|---|---|
| 19 Nov 2026 | The calm register | Replaced a 67-round file that contradicted itself |
| 24 Nov 2026 | The Motion kit on every surface | Owner supplied the Motion design-system skill |
| 25 Nov 2026 | Ink primary, 8/12/full radii, soft shadows | Owner was not satisfied with the buttons |
| 29 Nov 2026 | Swiss industrial print adopted from boards, stopped the same day | Owner stopped it after seeing it on the running app |
| 29 Nov 2026 | **Editorial minimalism replaces the Motion kit on every surface** | Owner approved after seeing it on the running People app |
| 29 Nov 2026 | Page ground `#FBFBFA`, white surfaces; per-app hue families removed | Part of the approved look; the pure-white rule of 15 Nov is amended, light only stays |
| 29 Nov 2026 | Newsreader titles, Geist interface, Geist Mono identifiers; 400/500/600 | Part of the approved look |
| 29 Nov 2026 | Tags in five pale tones replace the mint/sand/white tags; links are ink | Part of the approved look |
| 29 Nov 2026 | Field edge `#8F8E88`, darker than the trial's | 3:1 so a field can be found; the trial's edge was 1.7:1 |
| 29 Nov 2026 | Avatars one neutral look | Colour is for tags, the app primary and navigation icons |
| 29 Nov 2026 | Navigation icons back in full colour | Owner: "current icons are very dull" after they were greyed for a few hours |
| 29 Nov 2026 | Shared components read the font token; focus ring solid in the app primary; current place uses the darker primary step | Audit found Figtree on half the text, a 28% focus ring and 4.4:1 current-place text |
| 29 Nov 2026 | No scroll or ambient motion in the apps; entry motion on clor.in only | Dense work screens; figures never animate |
| 29 Nov 2026 | clor.in gets its own rules: Geist 600 headings, pill buttons, glass nav, photo cards, ambient glow, GSAP scroll motion | Owner tried the landing-page look live, asked for light and a centred hero, then said to make it real |
| 29 Nov 2026 | clor.in headings in Geist, not the trial's Outfit or the serif | One sans across site and apps; the serif stays an app title face |
| 6 Dec 2026 | clor.in becomes a futuristic 3D site: dark graphite hero on every page, light pages below, blue and orange, Rajdhani headings, code-built 3D in place of photos | Owner asked for content, type, pictures and 3D to look futuristic; supersedes the 29 Nov clor.in rules |
| 29 Nov 2026 | One muted primary per app (slate, terracotta, pine, umber, teal); grounds stay neutral | Owner: "primary colours use different for each"; reverses the same day's no-per-app-colour rule for the primary only |
| 29 Nov 2026 | Dashboard rows level, lone cards span, short side column sticky | Owner: check dashboards for empty places and align cards |
| 29 Nov 2026 | Kept from earlier: count line, one primary per screen, tags only on exception rows (lists of people keep Active), tick/cross approvals, no card-in-card, light only, money tabular and never mono, printed documents black on white, the twenty design laws | Product rules, not visual style |

## Books layout on every app (owner, 8 Dec 2026)

List pages, forms, record pages and buttons in People, Payroll, Attendance,
Admin centre and Ops follow Books' measurements (`packages/ui/src/books-layout.css`):
40px header bar with a hairline under it and a 24px title; column heads on
a pale wash of the app's primary (8%), 12px semibold, with 1px rules between columns; 40px rows
at 13px; text left, figures right, dates centred; 36px fields with a `#C8C8C8`
edge and 8px corners; 13px semibold buttons, 36px (28px small), white secondary
with a `#C8C8C8` edge, filled red danger. Each app keeps its own primary colour.

The page frame follows Books too (owner, 26 Dec 2026): the page is white and full width with one
12px gutter; the title sits in the bar at the top, 24px bold in the sans face on every app, with no
icon beside it; "How this works" sits in that bar, not on a line above it; the path above a title
shows only when it has three levels or more; tables run edge to edge with no frame (on phones, where
rows are cards, they keep the gutter); an empty list is centred; a section that only holds cards has
no frame of its own. Serif figures and headings stay on Home pages only.

A page has no caption that repeats its title or explains what a list is. Words that stay: a warning,
a legal duty or deadline, what an action will do, who may do it, what a figure counts, a field's
hint, and the line on a first-use empty list.

Home pages keep their own layout and are not changed by any of this.

## Cross-app finishing details

Books, People, Payroll, Attendance, Ops, Admin Centre and Console share the
same rules for control alignment, readable supporting text, visible keyboard
focus, and row separators. Use a single hue for an accent and its tints.
Keep named colours for distinct states and pair urgent states with explicit
words. Use slashed zeros for code, and hang opening quote marks outside the
text measure.

Full screens use the small viewport height. Wrap action rows and tabs on
phones. Normal tables fit their container at phone width. Wide comparison
and entry grids keep their own viewport where columns must stay readable.
Use opacity for group fades, tint overlay shadows with the surface accent,
and use eased stops for existing single-hue gradients. Aim for at least
24 frames per second on the tested device, with reduced motion respected.
