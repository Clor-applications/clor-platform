# Design System: CLOR apps (Admin center, Ops, People, Payroll)

For Google Stitch. Paste this file as the design context before asking Stitch for a screen. It restates the
adopted system in the root `DESIGN.md` (editorial minimalism, 29 Nov 2026) in Stitch's descriptive form. Where the
two differ, the root `DESIGN.md` wins. clor.in has its own rules and is not covered here.

## 1. Visual Theme & Atmosphere

A well-set working document. A warm off-white page carries white sheets edged by hairlines; a quiet serif names
each page and one plain sans does all the work. Colour is scarce: a near-black button for the single action that
matters, and small pale tags that state a status in a word. Nothing glows, floats or moves for its own sake.
The product handles salaries, tax and people's records, so the feeling to aim for is "obviously accurate".

- **Density: 7 of 10, "daily app, leaning dense".** Tables of 25 to 100 rows are the main object. Calm comes from
  wide margins and a held content width, not from fewer rows.
- **Variance: 3 of 10, "predictable".** Every list page has the same skeleton. Asymmetry appears only on overview
  pages, as one wide card beside one narrow card.
- **Motion: 2 of 10, "static, restrained".** A button presses, a menu wipes open, a hover tints. Figures never
  animate and nothing loops.

Product context: Indian HR, payroll, attendance and company administration for growing and medium companies.
Desktop first, all day; staff self-service on phones.

## 2. Color Palette & Roles

One neutral family, warm, plus one muted primary per app. The primary fills the primary button and marks the open
tab, the current place, a checked box and the focus ring. Nothing else takes it.

- **Admin center — Slate** (#334155)
- **People — Terracotta** (#B4532A)
- **Payroll — Pine** (#2F6B4F)
- **Ops — Teal** (#1F6F78)

Ask Stitch for one app at a time and name its primary.

- **Page Bone** (#FBFBFA) — the page behind everything, and the left rail
- **Sheet White** (#FFFFFF) — top bar, cards, tables, fields, dialogs, menus
- **Soft Band** (#F7F6F3) — row and menu hover, keystroke keys, disabled ground
- **Chosen Grey** (#EFEEEA) — the current place in navigation, a chosen chip, a selected row
- **Carbon Ink** (#111111) — text. Never pure black
- **Graphite** (#37352F) — secondary text; table cells that are not the row's name
- **Stone** (#6F6E69) — muted text: captions, column heads, help text, counts
- **Hairline** (#EAEAEA) — every divider, card edge and table rule, 1px
- **Control Edge** (#D9D8D4) — secondary button and chip outline
- **Field Edge** (#8F8E88) — text field outline, dark enough to find the field without its label
- **Brick** (#9F2F2D) — error text and error field edge, a danger button's word, an amount that must be paid

Status tags are the only colour on a screen. Pale ground, darker word of the same hue, always with a word:

- **Needs attention** — Blush (#FDEBEC) with Brick word (#9F2F2D): overdue, urgent, failed, missing, suspended
- **Waiting** — Straw (#FBF3DB) with Umber word (#7A5200): pending, on notice, awaiting approval
- **Good standing** — Sage (#EDF3EC) with Pine word (#346538): active, paid, posted, approved
- **In progress** — Mist (#E1F3FE) with Harbour word (#1F6C9F): in review, calculated, scheduled
- **Neutral** — Pebble (#F1F0ED) with Slate word (#55534E): archived, cancelled, a category

Banned: any purple, violet or blue button or glow; gradients; coloured card, section or row grounds; a second accent beside the app's primary; blue links (links are Carbon Ink, underlined); the logo orange anywhere in the interface; dark mode.

## 3. Typography Rules

- **Page title:** Newsreader, regular weight, 44px on a 48px line, letter-spacing tightened (-0.03em). One per
  page. Also used for a single key figure inside a card. This is a deliberate, owner-approved exception to "no
  serif in software": it appears only at 28px and above, never in a control, table or section head.
- **Interface:** Geist — body 14px on 21px; lead line 15px on 24px; small 13px; label 12px medium. Section heads
  and card titles are Geist semibold 16px. Three weights only: regular 400, medium 500 for control words and row
  names, semibold 600 for section heads and totals. No bold 700.
- **Mono:** Geist Mono 13px (12px under a name) — identifiers only: employee, invoice, voucher and pay run
  numbers, GSTIN, PAN, IFSC, UAN, and keystroke keys.
- **Money:** Geist with tabular figures, right aligned, rupee sign first, Indian grouping (₹11,02,340). Never
  mono. Two decimals on documents and ledgers.
- **Case:** sentence case everywhere. Uppercase with 0.05em tracking only on status tags and rail group headings.
- **Dates:** in words, "30 Nov 2026". Never ISO.
- **Banned:** Inter, Roboto, system-default stacks, any serif other than Newsreader, centred body text, prose
  wider than 65 characters.

## 4. Component Stylings

* **Buttons:** 36px tall (48px on phones), softly squared corners (6px), Geist medium 14px, an icon plus a word.
  Primary: the app's primary colour as fill, white word, no shadow, a shade darker on hover. Secondary: white with a Control
  Edge outline, Soft Band on hover. Ghost: no outline, Soft Band on hover. Danger: white, Brick word, fills Brick
  on hover and always confirms first. Pressing scales the button to 98%. One primary per screen, named verb plus
  object ("Approve leave"). No pill buttons, no glow.
* **Approve and reject:** a tick and a cross as two 32px square outline buttons. Approve acts at once with an Undo
  toast; reject opens a reason drawer.
* **Cards:** Sheet White, Hairline edge, gently rounded corners (12px), 28px padding, no shadow, 16px between
  cards. Never a card inside a card. A list page may place its table straight on the page under hairlines instead.
* **Tables:** head row 40px, label type in Stone on white over a hairline; body rows 56px on hairlines; the row's
  name in medium weight with its identifier in mono beneath; other cells Graphite; hover Soft Band; amounts right
  aligned; the total row semibold over a Carbon Ink rule.
* **Status tags:** 22px pills in the five tones above, no dot. Shown on rows that need attention; a list of
  people keeps "Active".
* **Tabs:** plain words in a row over a hairline; the open tab is medium weight with a 2px Carbon Ink underline,
  the rest Stone. A count follows the word in mono; a count that needs action sits in a Blush tag.
* **Filter chips:** 32px, 6px corners, Control Edge outline, word plus mono count; the chosen chip sits on Chosen
  Grey with a Carbon Ink outline.
* **Inputs:** label above (12px medium), field 36px, white, Field Edge outline, 6px corners; help or error text
  below in 12px. Focus: Carbon Ink outline plus a 2px Carbon Ink ring set 2px off. Error: Brick outline and a
  message that says what is wrong and how to fix it ("A PAN has 10 characters. This one has 8."). No floating
  labels. A money field has a "₹" block on Soft Band at its left.
* **Checkbox, radio, switch:** 16px; checked fills Carbon Ink. The switch is a small pill used only where the
  change takes effect at once.
* **Avatars:** 32px circles, initials in semibold 11px on Soft Band with a hairline. One look for everyone; no
  colour per person.
* **Figures:** a small Stone label over a 44px Newsreader value, inside a card, with definition rows beneath
  (small type, a hairline over each row, term left and value right).
* **Meter:** an 8px rounded bar on Hairline with a Carbon Ink fill, Brick past the limit, always with the numbers
  written beside it.
* **Menus, popovers, dialogs, drawers:** Sheet White, Hairline edge, 12px corners and one very soft shadow
  (0 8px 24px at 5% ink). Dialog 440px wide; its title asks the question with its object ("Approve leave for
  Rohan Deshpande?"). Drawer 480px from the right.
* **Notices:** a white card with a status tag in front of the sentence. No coloured left bar, no tinted ground.
* **Loaders:** skeleton rows at the table's 56px height that pulse softly. No circular spinner on a page.
* **Empty states:** one sentence saying what will appear here and one button that adds the first item. No
  illustration on list pages.
* **Error states:** an inline problem notice with Retry; the last good data stays on screen.
* **Keystroke keys:** small mono keys with 4px corners on Soft Band with a hairline, as in the search field's "⌘K".
* **Icons:** one line set at 16px with a slightly heavy stroke. No emoji, no multicolour icons.

## 5. Layout Principles

- **Shell:** a 56px white top bar closed by a hairline: CLOR wordmark, the app's name in Stone, a search field on
  Soft Band with a "⌘K" key, the company name, Help, and the account avatar. No coloured bar.
- **Navigation:** People, Admin center and Ops keep a left rail on Page Bone with one hairline on its right:
  places as plain words, the open place on a Chosen Grey fill with 6px corners; beneath, that place's pages in
  groups headed by a small uppercase label. Payroll has five places, so they sit in the top bar and the open
  place's pages form a quiet row of links above the title.
- **Content width:** held to 1080px (1120px on a page without a rail), centred in the work area, 24px gutters,
  48px of air above the title.
- **Page header:** an optional small Stone caption (company, role or pay period), the Newsreader title, then the
  count line in 15px: "38 working now · 2 on leave today · 1 joining" — first clause semibold, zero clauses
  dropped. One primary button at the right with secondaries to its left.
- **List page skeleton, top to bottom:** header, tabs, a row with search and filters, the table, a count and
  Previous / Next. Nothing else.
- **Overview pages:** cards on a CSS grid, 16px gap. Cards in a row share one height; a lone card spans the row;
  no empty cell is left beside a card. Pair one wide card with one narrow card rather than three
  equal cards in a row. At most four figures on a page.
- **Forms:** two columns up to 720px wide; sections are a semibold 16px heading over a hairline.
- **Grid, not offsets:** CSS Grid for page structure; no overlapping or absolutely stacked content.
- **Printed documents** (payslip, invoice, offer letter): white, square corners, a 1px ink box, black on white.

### Per app

- **Admin center** — Home: caption "company · role", title "Hello, {first name}", count line of top actions,
  active apps and pending invitations; a "Top actions" list (tag, title, one line, one button per row); "At a
  glance" cards for Members, Apps, Plan and Security, each a Newsreader figure over definition rows. Other
  screens: members table, roles matrix, billing and invoices, audit log.
- **Ops** (CLOR staff console) — same parts, plus a thin Carbon Ink "Staff" strip above the top bar so staff
  always know they are in a customer's data. Customer header, approval queue with a two-person rule, ticket
  thread with internal notes on Soft Band, pricing editor, system health rows.
- **People** — rail places: Home, Employees, Time, Hiring, Performance, Engage, Reports, Insights. Employees is
  the reference list page: columns Employee, Designation, Works at, Joining date, Status. Home: requests waiting
  for you with tick and cross in place, my time today, team overview figures, who is out today.
- **Payroll** — top-bar places: Overview, Pay runs, Salaries, Reports, Settings. Pay runs: a wide card with the
  open period, its net pay as the Newsreader figure and "2 to resolve" in Brick, beside a narrow card of four
  totals; then status tabs and a table with columns Pay run, Period, Pay date, People, Gross, Net pay, Status.
  The pay run itself is a five-step flow: People, Days, Checks, Review, Accounting.

## 6. Responsive Rules

- Below 768px every multi-column layout becomes one column; the rail becomes a 56px bottom tab bar.
- No sideways scrolling of the page. A table with more than three columns scrolls inside its own box or turns
  into two-line entries.
- Controls and rows grow to 48px; every tap target is at least 44px.
- The title steps down to 32px; body text never goes below 14px.
- Toolbars wrap; the primary button goes full width under the count line.

## 7. Motion & Interaction

- Press: scale to 98% over 0.14s with a soft ease-out. Hover tints over 0.15s.
- Menus and popovers wipe open from the top in 0.2s; a drawer wipes in from the right; a dialog fades.
- Lists appear at once: no staggered or cascading entry on work screens.
- No perpetual or ambient animation. The only loops are a skeleton's pulse and a button's small busy mark.
- Totals, counts and money never count up or animate.
- Transform and opacity only. Everything stops under reduced-motion.

## 8. Anti-Patterns (Banned)

- No emoji, anywhere, including as icons.
- No Inter, Roboto or default system font; no serif except Newsreader at title size.
- No pure black (#000000); no purple, violet or blue buttons; no neon or outer glow.
- No gradients, glass blur, coloured section or card backgrounds, or a second accent beside the app's primary.
- No pill-shaped buttons or cards; no radius other than 4, 6, 12 or full; no shadow on anything that does not float.
- No three equal cards in a row as a feature strip; no card inside a card; no KPI tile showing zero.
- No uppercase except tags and rail group headings; no bold 700.
- No money in mono; no centred body text; no ISO dates; no raw codes such as APP_NOT_SUBSCRIBED.
- No status shown by colour alone; a tag always carries a word.
- No time-of-day greetings ("Good morning"), no exclamation marks, no words like "seamless", "effortless",
  "powerful", "elevate".
- No placeholder names ("John Doe", "Acme"); use Indian names and companies, for example Meera Shah, Ravi Kumar,
  Meridian Facilities Pvt Ltd, employee codes MF-001. No invented customer quotes or logos.
- No fake round figures (99.9%, 50%); use plausible uneven ones (₹11,02,340; 38 of 41).
- No "Scroll to explore", scroll arrows or bouncing chevrons; no custom cursors.
- No overlapping elements; no circular page spinners; no illustration on a list page.
