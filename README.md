# Customer Advocacy – Lightning Web Components

Three components:
- **Advocacy Command Centre** (Home page, or any app page)
- **Advocacy Timeline** (Account and Contact pages)
- **Advocacy Act Milestones** (Act of Advocacy pages)
- **Advocacy Status Path** (Act of Advocacy pages)

# Reading your picklists

All three components read their lists straight from your fields, with nothing typed in:
- **Status colours** from the `Status__c` values: a value containing *Published*, *Active*, *Complete* or *Live* is green; *Cancelled*, *Declined*, *Rejected* or *Withdrawn* is red; *Hold*, *Pending*, *Review*, *Waiting* or *Approval* is orange. So **Published/Active** is green.
- **Types** from the `Type__c` picklist: filter options, Coverage columns, and which types count as stories. A multi-select `Type__c` also works; an act then counts under each of its types.

The colour and story settings are optional overrides: blank by default. **If you placed a component before this update**, open the page in Lightning App Builder and clear any old values in those settings (Green, Orange, Red statuses, Story types and Phases). The old typed defaults were saved with the page and would otherwise still apply.

# Advocacy Command Centre

A clickable dashboard for the Home page. Everything filters everything: pick a filter, click a tile, a bar, a month or a matrix cell, and the whole page reloads for that slice. Active filters show as pills you can remove one at a time, or all at once with **Clear all**.

**Filters:** Period (last 12 months, this quarter, last quarter, this fiscal year, next 90 days, all time), Geo, Industry, Owner / Queue, Submitter, Type (from `Type__c`), Tier (from `Tier__c`) and Status. Owner / Queue also offers **My acts**, **My queues** (queues you're a direct member of) and **All queues (unassigned)**, then each user and queue.

**Acts without a date** (often new requests sitting in a queue) are placed in the period by their created date, so they don't drop out of the default view. On the Timeline they appear as "No date". Quarters follow the org's fiscal year setting.

**Headline tiles**

| Tile | How it's worked out | Click |
| --- | --- | --- |
| Active advocates | Distinct contacts (`Contact__c`) with an act dated in the last 12 months | — |
| Stories in production | Open acts whose `Type__c` value reads like a story (case study, story, video, testimonial, blog), worked out from the picklist; hover the tile to see which | Filters to them |
| Acts this quarter | Acts dated this fiscal quarter, compared with last quarter | Filters to them |
| Open acts | Acts not in a published (green) or cancelled (red) status, read from `Status__c` (so Published/Active is published), plus how many are past their date | Filters to them |
| Fatigue warnings | Contacts with 3 or more acts in 6 months (settings) | — |
| Influenced revenue | `iARR__c` and `Billed_iARR__c` side by side, summed once per account that had an act in the last 12 months | — |

The headline tiles follow the Geo, Industry, Owner, Submitter, Status and Source filters. The Period, month and tile filters only narrow the lenses and the acts list, so the headline numbers stay stable.

**Timeline** (always shown, above the tabs): acts per month, following every filter and every bar, cell, tile or chip you click. Clicking a month filters the rest of the page, but the Timeline keeps showing all months, with the picked one highlighted. A switch plots by **Act date** (`Date__c`) or **Date created**. A dashed **Today** line splits past from future. Planned acts up to 12 months ahead appear even when the period ends today. With Act date, undated acts are counted in a note under the chart.

- **Stacked bars.** Each month is split by **Group by**: Status (default), Tier, Type, Industry or Geo. With Status, the segments are Published (green), In progress (blue), On hold (orange), **Slipped** (red: dated before today, still open and not on hold), Planned (hatched, after today) and Cancelled (grey). Other groupings show the six largest values plus "Other", and future months are hatched. The legend shows each series' total.
- **Fiscal quarters.** Months are banded by quarter and labelled ("Q4 FY27"). The fiscal year comes from the component settings: **Fiscal year start month** (default 2, so 1 February to 31 January) and **Fiscal year named by** (default *end*, so Feb 2026 to Jan 2027 is FY27). Set the start month to 0 to use Setup › Fiscal Year instead. The quarter tiles and the *This quarter*, *Last quarter* and *This fiscal year* periods use the same setting.
- **Targets.** A dashed line marks each month's target from **Advocacy Target** records (green once met). Targets are programme-wide, so they show only when no filters are applied; a note says when they're hidden.
- **Key dates.** Pins above each month for **Advocacy Key Date** records (FUSION / events, launches, earnings calls and others) and, optionally, Campaigns whose Type is listed in the *Campaign types shown as timeline pins* setting. Hover over a pin (or tab to it) for a card with the name, type, dates, Campaign status and description; click to open the record. "Add key date" sits under the chart.
  - **Icons:** set them in App Builder with **Pin icons**, as `Label = icon` pairs separated by semicolons. Labels are Key Date Categories or Campaign Types, and `Campaign` covers any Campaign Type not listed. The default is `FUSION / Event = utility:event; Launch = utility:announcement; Earnings call = utility:moneybag; Other = utility:pin; Campaign = utility:campaign`. To give one key date its own icon, fill in its **Icon** field (e.g. `utility:favorite`). Icon names are listed at lightningdesignsystem.com/icons; utility icons sit on a coloured circle, and standard icons keep their own colour.
  - **Hover text:** Key Dates use their **Description** field; Campaigns use the Campaign's Description, Start and End Date and Status.
- **Days to publish.** The row under the bars shows the average days from an act's created date to `Date_Published__c`, by the month it was published, with the overall average under the chart. Hidden if `Date_Published__c` doesn't exist.

**Workload** (tab after Owner / Queue): open acts (not published or cancelled) per owner and queue, by Act date, for this month and the next five. Cells get darker as they get busier; click one to filter the page to that owner and month. Shows the 12 busiest owners.

**Lenses** (tabs, in this order: Owner / Queue, Workload, Status, Tier, Geo & Industry, Coverage, Source, Submitter; each row shows the number of acts plus iARR and Billed iARR, each account counted once):
- **Submitter** (`Submitter__c`; a lookup shows the name)
- **Owner / Queue** (`OwnerId`; queues are labelled)
- **Status** (`Status__c` in picklist order, coloured green, orange or red; `Status_Reason__c` values as chips underneath, each clickable)
- **Tier** (`Tier__c` in picklist order, first value = highest priority; "No tier" last; click a tier to filter)
- **Geo & Industry** (`Account.GEO__c` and `Account.Industry`, plus a Geo × Industry matrix; click a cell to filter both)
- **Coverage**: an Industry × Type whitespace matrix. Types come from `Act_of_Advocacy__c.Type__c`, with every picklist value shown as a column, so types with nothing yet show as gaps. Each cell says **Covered** (enough published acts; 2 by default), **Thin** (some published) or **Gap** (none published), plus how many are in progress. **Hero industries** (setting) are always the first rows, marked "Hero", even with no acts; the 10 busiest other industries follow. Click a cell to filter the page to that industry and type.
- **Source** (appears once a `Source__c` field exists)

**Layout:** the Timeline runs full width at the top. Below it, Needs action & suggestions (about 60%) sits beside Incoming signals (about 40%), and the lenses and the acts table follow at full width. On a narrow screen the two panels stack.

**Needs action & suggestions** has three tabs, **All**, **Warnings** and **Suggestions**, each with a count. Items are sorted most urgent first, labelled Warning or Suggestion, and can be dismissed. On a wide screen they show as a two-column grid.

Warnings:
- consent missing or refused on an open act → *Open*
- an open act in a queue that is dated within 14 days (or already past), or undated and in the queue for more than 14 days → *Assign to me* (sets the owner to you) or *Open*. The time in the queue comes from **Owner field history**: the last owner change is when it went into that queue. If there's no history row, it counts from the created date.
- waiting (orange) status for more than 14 days → *Open*
- still at the first status after its date → *Open*
- published but no content link → *Open*

Suggestions:
- **Set a Tier** for an open act with no `Tier__c`, with the reasons shown as chips → *Set Tier 1* (one click) or *Open*. The scoring:
  - Hero industry (from the *Hero industries* setting): 2 points.
  - Contact seniority, from the contact's **Title**: C-level (Chief…, CEO, CFO, CIO and similar, President, Founder, Managing Director) 3, VP, SVP, EVP, Head of or General Manager 2, Director 1.
  - Account iARR: 3 at $1M or more, 2 at $250K or more, 1 at $50K or more (the thresholds are settings).
  - 6–8 points suggests the first `Tier__c` value, 3–5 the second, 0–2 the third. Highest scores come first.
- **Plan an owner** for a queued act planned more than 14 days ahead: it shows the date to assign someone by (14 days before the act date) → *Assign to me* or *Open*
- a contact asked too often → *Open contact*
- whitespace in a hero industry: a type with nothing published, for example "no published Customer video in Healthcare" → *Show Healthcare · Customer video* (applies both filters)
- a geo or industry with acts but nothing published this period, with its iARR → *Show …* (applies the filter)

Suggestions are rule-based, so the same data always gives the same advice.

**Incoming signals:**
- opportunities closed-won in the last 30 days on accounts with **no act yet**, with iARR and Billed iARR → *Create act* (pre-fills Account and Opportunity)
- acts created in the last 7 days that are still at the first status, labelled with their `Source__c` value once that field exists → *Open*

**Acts list:** the 50 most recent matching acts, with links to the act and account.

**Setup notes** (folded away at the bottom) list any field the component looked for and couldn't find or see, so you know what to add.

To add it: **Setup › Lightning App Builder**, open your Home page, drag **Advocacy Command Centre** into the main region, save and activate. Give users the **Advocacy Timeline User** permission set (it covers both Apex classes and read access to targets and key dates). Give the advocacy team the **Advocacy Command Centre Admin** permission set too, so they can add and edit targets and key dates.

**Adding targets and key dates.** Open the **Advocacy Targets** tab and create one record per month: *Month* (any date in the month; the first is tidiest) and *Target* (number of acts). Two records for the same month are added together. Open the **Advocacy Key Dates** tab for events: *Name*, *Date* and *Category* (FUSION / Event, Launch, Earnings call, Other). To change the tab icons, edit the tabs in Setup › Tabs.

## Where to add fields and data

| Add or check | Why | Without it |
| --- | --- | --- |
| `Act_of_Advocacy__c.Source__c` (picklist: Tribble, NPS, FDE report, Slack, Sales nomination, Closed-won, Earnings…) | Source lens; signals say where each act came from | No Source lens; new acts show as "New act" |
| `Act_of_Advocacy__c.Date__c` filled on every act | Timeline, quarter counts, advocates, fatigue | Undated acts are left out of those (the Timeline says how many) |
| `Act_of_Advocacy__c.Contact__c` filled | Active advocates and fatigue | Those tiles stay at 0 |
| `Act_of_Advocacy__c.Submitter__c` (lookup to User recommended) | Submitter lens and filter | Lens hidden |
| `Act_of_Advocacy__c.Tier__c` (picklist, highest priority first: Tier 1, Tier 2, Tier 3) | Tier lens, filter and column; Tier badge on the Account and Contact timelines | Tier parts hidden |
| `Act_of_Advocacy__c.Type__c` (picklist recommended: Case study, Customer video, Reference call, Event speaker, Press / analyst, Peer review…) | Type filter, Coverage matrix columns, Stories in production | No Coverage tab; Stories tile stays at 0 |
| **Hero industries** setting, using your exact Account Industry values | Coverage rows and whitespace suggestions | Coverage shows the busiest industries only |
| `Act_of_Advocacy__c.Consent__c` (checkbox or picklist) | Consent actions | No consent actions |
| `Act_of_Advocacy__c.Content_URL__c` | "Add the content link" action | Action not shown |
| `Account.GEO__c`, `Account.Industry` filled | Geo & Industry lens, filters, gap suggestions | Lens shows "No geo" / "No industry" |
| `Account.iARR__c`, `Account.Billed_iARR__c` filled | Money on tiles, lenses, signals | Shown as "—" |
| A **queue** for advocacy intake, with new requests owned by it | Owner / Queue lens and filters, "Assign to me" | No queue actions |
| Sharing: users who should see queue-owned acts | Queue-owned records follow your sharing model; with a Private default, only queue members (and people above them in the role hierarchy) can see them | Those users won't see queue acts in any view |
| Fiscal year settings on the component (default February start, named by end year) | Quarter tiles, periods and the Timeline's quarter bands | Set the start month to 0 to follow Setup › Fiscal Year |
| `Act_of_Advocacy__c.Date_Published__c` (Date or Date/Time), filled when an act is published | Days to publish on the Timeline | Row hidden |
| **Advocacy Target** records (one per month) | Target line on the Timeline | No target line |
| **Advocacy Key Date** records (FUSION, launches, earnings calls) | Pins on the Timeline | No pins |
| Multi-currency orgs | iARR is summed as stored | Amounts in different currencies are added together, so convert them first or ask for conversion to be added |



# Advocacy Act Milestones

A record-page card for **Act of Advocacy** that puts the act's date fields on one line, in date order:

| Field | Shown as |
| --- | --- |
| `Date__c` | Act date |
| `Date_Sent_To_Customer__c` | Sent to customer |
| `Date_Consent_Granted__c` | Consent granted |
| `Date_Published__c` | Published |
| `Date_to_be_Actioned__c` | To be actioned |
| `Date_Archived__c` | Archived |

- Past dates are green ticks, future dates are dashed and blue, and a **Today** marker sits between them. The gap between each pair of stops is shown above the line ("+19 days").
- **Overdue:** once `Date_to_be_Actioned__c` has passed and the act has no published or archived date, it turns red ("overdue by 8 days").
- **Summary:** created to published (or "open for" while not done), sent to consent, and sent to published.
- **Checks:** published with no consent date, published before consent was granted, published before it was sent, archived before published.
- **Not set yet:** the fields with no date, so it's clear what's left. The pencil opens the record's edit form.
- In a narrow region (the right-hand sidebar) the stops stack vertically.

No Apex: it reads the record directly, so field-level security applies. A field that is missing or hidden from the user is skipped and named in a note at the bottom.

**Settings (App Builder):** the list of date fields (rename a stop with `Field__c: Label`, add any other Date or Date/Time field), *Show Created date as the first stop*, which fields are deadlines (default `Date_to_be_Actioned__c`), and which fields mark the act as done (default `Date_Published__c, Date_Archived__c`).

To add it: open an Act of Advocacy, **Edit Page**, drag **Advocacy Act Milestones** (under Custom) onto the page, save.

# Advocacy Status Path

A path for the **Act of Advocacy record page**, built from `Status__c`, with `Status_Reason__c` and **Suggested Next Steps** underneath.

- **Phases**: statuses are grouped into a few phases, so the path fits a normal page column. The phases come from the **Phases** setting (below). Clicking a phase that holds several statuses shows them as chips underneath: done ones get a tick, the current one is in its status colour, and you click a chip to pick it. A phase with a single status, such as Closed, picks that status directly. Hovering over a phase lists the statuses inside it.
- **The whole card takes a soft tint of the status colour**, with a matching border and a slim bar across the top: green for a published status (such as Published/Active), orange for a waiting one (such as On Hold), red for a cancelled one (such as Cancelled), and white for anything else. Colours are read from the `Status__c` values themselves, word by word. Text stays dark on every tint. The current step in the path keeps the full colour, so it stands out. The tints are CSS variables at the top of `advocacyStatusPath.css`. If a value could be more than one colour, red wins over green, and green over orange.
- **Picking a status that needs a reason opens the Status Reason picker straight away.** That means one listed under "Statuses that need a reason" (Cancelled by default), or one with dependent Status Reason values. Save stays disabled until a required reason is picked, then saves both fields. Picking a status without reasons closes the picker.
- **Suggested Next Steps** (up to 5) appear under the status. They combine:
  1. consent problems (refused, missing or pending), which always come first;
  2. the **Description**: sentences that read like an action, a wait or a deadline are quoted back (for example *"Waiting on Legal to approve the wording."*), and keywords add hints, such as anonymity, embargo, legal, approval, translation, press, event, video or the account team;
  3. rules on status, type, how long it has been in progress, and whether there is a content link.
  Steps taken from the Description get a document icon and a note. The rules and wording are in `lwc/advocacyNextSteps/advocacyNextSteps.js`, which the timeline uses too.
- The **Mark as Current Status / Mark Status as Complete** button is at the bottom of the card. "Complete" moves to the next status that isn't red.
- The component never grows wider than its column. If the phases still don't fit (for example in a narrow sidebar), **left and right arrows** appear, the current or selected step scrolls into view, and the arrow keys and Home/End move along the path. Enter or Space picks a step.
- The pencil next to Status Reason edits the reason without changing the status. Users without edit access see the path without buttons. Saves go through Lightning Data Service, so validation rules apply.

Settings in Lightning App Builder:

| Setting | Default |
| --- | --- |
| Phases | blank: statuses grouped automatically by colour (In progress · On Hold · Published/Active · Cancelled) |
| Green statuses | blank: read from `Status__c` (words like Published, Active, Complete, Live) |
| Orange statuses | blank: read from `Status__c` (words like Hold, Pending, Review, Waiting, Approval) |
| Red statuses | blank: read from `Status__c` (words like Cancelled, Declined, Rejected, Withdrawn) |
| Statuses that need a reason | blank: red statuses need a reason |
| Description field | `Description__c` |
| Type, Date, Consent, Content link fields | `Type__c`, `Date__c`, `Consent__c`, `Content_URL__c` |

**Setting the phases.** Write each phase as `Phase name: Status, Status`, and separate phases with `|`, in the order they should appear. Status names match the picklist value or label, regardless of case. For example:

```
Plan: Proposed | Prepare: In Progress, On Hold | Live: Published/Active | Closed: Cancelled
```

- A status you leave out still shows, as a phase of its own, after the phase of the status before it in the picklist. Nothing disappears.
- A name that doesn't match any status shows a short note on the card (for example *Phases setting: "Retired" is not a Status value*).
- Leave the setting blank to group statuses automatically by colour.
- Phase names are free text, so use whatever the team says, such as "Sourcing", "In approval" or "Live".

The Description, Type, Date, Consent and Content link fields are optional: a missing or misspelt field is simply ignored. Only `Status__c` and `Status_Reason__c` must exist.

To add it, open any Act of Advocacy, choose **Edit Page**, drag **Advocacy Status Path** to the top of the page, and remove the standard Path component if it's there.

## Contact fatigue

The Status Path warns when the act's contact has been asked too often, using the same rule as the Command Centre: **3 or more acts dated in the last 6 months** (up to today), not counting cancelled (red) statuses. Both numbers are settings (*Fatigue window (months)*, *Fatigue limit (acts)*), and *Hide contact fatigue* turns it off.

- **Over the limit:** a red banner at the top of the card lists the acts that count, and the Contact field gets an "Asked 3× in 6 months" badge.
- **One below the limit:** a softer amber banner.
- Only shown while the act is open (not published or cancelled).
- **Suggested contacts:** up to three other contacts at the same account who aren't fatigued, ranked by fewest recent acts, never asked first, then seniority from Title (C-level, VP / Head of, Director), then longest since they were last asked. The top one is marked *Best match*, and chips show why.
- **Reassign:** pick a suggestion, or *Choose another contact…* for anyone at the account (fatigued contacts are labelled). A confirm step changes `Contact__c` and, unless you untick them, resets Consent to blank (the consent on file came from the previous contact) and adds a note to the Description: "Reassigned from Priya Shah (contact fatigue), 10 Dec 2026."
- Uses the Apex class `AdvocacyContactFatigueController` (in the **Advocacy Timeline User** permission set). Reassigning needs edit access to `Contact__c`; without it the suggestions are hidden.

# Advocacy Timeline

A card for the **Account and Contact record pages** that shows Acts of Advocacy (`Act_of_Advocacy__c`) as a horizontal timeline, matching the Kestrel Financial mock-up. On an Account it lists the account's acts (filtered on `Account__c`); on a Contact it lists that person's acts (filtered on `Contact__c`).

- one column per act, oldest on the left, with an icon by type, the date, a **Tier badge** from `Tier__c` (the first picklist value is the highest priority and shows darkest; acts with no tier show a dashed "No tier" badge), the contact (a link to the Contact record), the related opportunity, a status badge, the consent for that act and a link to the content
- a dashed **Today** marker between past and future acts
- a shaded **fatigue window** (last 6 months by default) and a warning when one contact has been asked too often
- the account's advocacy **consent** in the footer (optional)
- **New** (creates an act with the Account already filled in), **Refresh**, and **View all (n)** (opens the related list)

### Account page vs Contact page

| | Account page | Contact page |
| --- | --- | --- |
| Acts shown | All acts on the account | Acts where this person is the contact, across accounts |
| Name under each act | The contact (links to the Contact) | The account (links to the Account) |
| Fatigue warning | Any contact asked too often | This contact asked too often |
| **New** pre-fills | Account | Contact and the Contact's Account |
| **View all** | Account's related list | Contact's related list |
| Consent footer | Account consent field | The Contact's Account consent field |

## What's in the package

| File | Purpose |
| --- | --- |
| `lwc/advocacyTimeline/*` | The component: markup, logic, styles and App Builder settings |
| `classes/AdvocacyTimelineController.cls` | Apex that reads the acts, works out fatigue and reads consent |
| `classes/AdvocacyTimelineControllerTest.cls` | Unit tests (5 methods) |
| `permissionsets/Advocacy_Timeline_User` | Grants access to the Apex class |
| `lwc/advocacyStatusPath/*` | The Status path for Act of Advocacy pages |
| `classes/AdvocacyContactFatigueController.cls` (+ test) | Contact fatigue and suggested contacts for the Status Path |
| `lwc/advocacyActMilestones/*` | The date milestones card for Act of Advocacy pages (no Apex needed) |
| `lwc/advocacyNextSteps/*` | Shared next-step and consent rules, used by the timeline and the path |
| `lwc/advocacyCommandCentre/*` | The Home page Command Centre |
| `classes/AdvocacyCommandCentreController.cls` (+ test) | Apex behind the Command Centre |
| `objects/Advocacy_Target__c`, `objects/Advocacy_Key_Date__c` (+ tabs) | Monthly targets and key dates for the Timeline |
| `permissionsets/Advocacy_Command_Centre_Admin` | Create and edit targets and key dates |

## Fields it uses

The only fields the code relies on are the three lookups you described: `Account__c`, `Contact__c` and `Opportunity__c`. Everything else is a setting in Lightning App Builder, because the other field names weren't known when this was built:

| Setting | Default | Notes |
| --- | --- | --- |
| Date field | `Date__c` | **Required.** Date or Date/Time. Use `CreatedDate` if the object has no date of its own. |
| Type field | `Type__c` | Drives the title and icon. Blank = record name and a generic icon. |
| Status field | `Status__c` | Drives the badge. Blank = no badge. |
| Content link field | `Content_URL__c` | URL or text field. A "View content" link appears under every act where it has a value; bare domains get `https://` added, other schemes are ignored. |
| Act consent field | `Consent__c` | Consent for that act, checkbox or picklist. Shown under each act as "Consent given" (green tick), "No consent" (red cross) or "Consent: <value>" (clock). |
| Description field | `Description__c` | Shown in each act's **Show details** panel (collapsed by default). Rich text keeps its formatting. Blank = panel shows next steps only. |
| Account consent field | *(blank)* | e.g. a multi-select picklist stamped at closed-won. Shown in the footer. |
| Acts to show | 5 | Most recent N acts (max 20). |
| Fatigue window / threshold | 6 months / 3 asks | Set the window to 0 to turn warnings off. |

If a type, status, link or consent field name is wrong, the card still loads and shows a small "Setup note" naming the field. A wrong date field stops the card with a message saying what to fix.

**Show details** (an arrow under each act, collapsed by default) opens that act's description and up to three **Suggested next steps**. The suggestions come from simple rules on status, consent, contact fatigue, age and whether a content link exists, for example "Confirm consent before this is used externally", "In progress for 21 days: chase the approver" or "Share the link with the account's AE and CSM". Points from the Description are included too. The rules and wording are in `lwc/advocacyNextSteps/advocacyNextSteps.js`.

**Icons** are picked from keywords in the type value (analyst, video, event/speaker, case study/story, quote/press, reference/call, review). **Badge colours** come from keywords in the status value: green for published/completed/live, orange for legal/review/pending/in progress/draft, red for cancelled/declined, grey for anything else (such as Proposed). Both lists are at the top of `advocacyTimeline.js`.

## Deploy

With the Salesforce CLI, from this folder:

```bash
sf org login web --alias uat --instance-url https://test.salesforce.com
sf project deploy start --source-dir force-app --target-org uat --test-level RunSpecifiedTests --tests AdvocacyTimelineControllerTest --tests AdvocacyCommandCentreControllerTest
sf org assign permset --name Advocacy_Timeline_User --target-org uat
```

Then open an Account, choose **Edit Page**, drag **Advocacy Timeline** (under Custom) onto the layout, check the field names in its settings, and save and activate. Do the same on a Contact page. Each page has its own copy of the settings.

## Before you deploy, check

1. **Field names.** Look up the real API names of the type, status, date and URL fields on `Act_of_Advocacy__c`. Set them as the App Builder defaults in `advocacyTimeline.js-meta.xml`, and as the constants at the top of the test class.
2. **Required fields and validation rules.** The test inserts Accounts, Contacts, Opportunities and acts with only the fields above filled in. If `Act_of_Advocacy__c` has other required fields or validation rules, add values for them in `newAct()` in the test class.
3. **Access.** Users need read access to `Act_of_Advocacy__c` and its fields through their profile or permission sets. All queries run in user mode, so field and sharing rules are respected and hidden fields simply don't show.
4. **API version** is 62.0. Raise it in `sfdx-project.json` and the `-meta.xml` files if your org standard is newer.

## If the card keeps spinning

1. **Clear Lightning's cache.** Lightning can keep serving an older copy of the component after a redeploy. Do a hard refresh (Ctrl/Cmd + Shift + R). If that doesn't help, untick *Enable secure and persistent browser caching* in Setup › Session Settings while testing.
2. **Check the browser console.** A line `advocacyTimeline: loaded in … ms` means the server answered. If it never appears, the Apex call is still running or was blocked.
3. **Check a debug log.** In Setup › Debug Logs, trace your user, reload the Account, and look for `AdvocacyTimelineController` with a limit or permission error.

After 10 seconds the card says it is still waiting, so a slow server call is easy to tell apart from a broken page.

## Local tests

`__tests__/advocacyTimeline.test.js` is a Jest test with mocked data (`npm install`, then `npm test`). `.forceignore` keeps it and `node_modules` out of deployments.

This has been checked with the LWC compiler, an Apex parser and the Jest test. It has not yet been deployed to an org, so run the tests on the first deploy to UAT.
