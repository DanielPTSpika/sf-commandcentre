import { createElement } from 'lwc';
import AdvocacyCommandCentre, { parseIconMap } from 'c/advocacyCommandCentre';
import getCommandCentre from '@salesforce/apex/AdvocacyCommandCentreController.getCommandCentre';
import { updateRecord } from 'lightning/uiRecordApi';

jest.mock('@salesforce/apex/AdvocacyCommandCentreController.getCommandCentre', () => ({ default: jest.fn() }), { virtual: true });

const mockNavigate = jest.fn();
jest.mock('lightning/navigation', () => {
    const Navigate = Symbol('Navigate');
    const NavigationMixin = (Base) =>
        class extends Base {
            [Navigate](ref) {
                mockNavigate(ref);
            }
        };
    NavigationMixin.Navigate = Navigate;
    NavigationMixin.GenerateUrl = Symbol('GenerateUrl');
    return { NavigationMixin };
});
jest.mock('lightning/pageReferenceUtils', () => ({
    encodeDefaultFieldValues: (v) => Object.entries(v).map(([k, x]) => `${k}=${x}`).join(',')
}));

const g = (key, label, count, extra = {}) => ({ key, label, count, accountCount: 1, iarr: 1000000, billedIarr: 800000, published: 0, open: count, isQueue: false, children: [], ...extra });

export const SAMPLE = {
    kpis: { activeAdvocates: 169, storiesInProduction: 23, storiesDueThisMonth: 7, actsThisQuarter: 41, actsLastQuarter: 33, openActs: 58, openPastDate: 5, fatiguedContacts: 6, influencedAccounts: 88, influencedIarr: 18400000, influencedBilledIarr: 15100000, thisQuarterStart: '2026-11-01' },
    bySubmitter: [g('005A', 'Tom Reilly', 12), g('005B', 'Sarah Lin', 7), g('__none__', 'No submitter', 2)],
    byOwner: [g('005C', 'Bridget Hanley', 15), g('00GQ', 'Advocacy Intake', 6, { isQueue: true })],
    byMonth: [
        g('2026-10', 'Oct 2026', 9, { target: 10, avgDaysToPublish: 41.6, publishedThisMonth: 3, children: [g('published', 'Published', 3), g('inProgress', 'In progress', 4), g('slipped', 'Slipped', 2)] }),
        g('2026-11', 'Nov 2026', 14, { target: 12, children: [g('published', 'Published', 6), g('inProgress', 'In progress', 6), g('onHold', 'On hold', 2)] }),
        g('2026-12', 'Dec 2026', 4, { future: 1, target: 12, children: [g('inProgress', 'In progress', 3), g('planned', 'Planned', 1)] }),
        g('2027-01', 'Jan 2027', 3, { future: 3, children: [g('planned', 'Planned', 3)] }),
        g('__none__', 'No date', 2)
    ],
    timelineGroup: 'status',
    timelineSeries: [
        { value: 'published', label: 'Published' },
        { value: 'inProgress', label: 'In progress' },
        { value: 'onHold', label: 'On hold' },
        { value: 'slipped', label: 'Slipped (past date, not published)' },
        { value: 'planned', label: 'Planned (after today)' },
        { value: 'cancelled', label: 'Cancelled' }
    ],
    fyStartMonth: 2,
    fyNamedByStartYear: false,
    targetsApply: true,
    hasTargets: true,
    keyDates: [
        { key: 'kd-1', name: 'FUSION London', eventDate: '2026-11-18', category: 'event', categoryLabel: 'FUSION / Event', recordId: 'a0K000000000001AAA', sourceLabel: 'Key date' },
        { key: 'kd-2', name: 'Q3 earnings call', eventDate: '2026-12-03', category: 'earnings', categoryLabel: 'Earnings call', recordId: 'a0K000000000002AAA', sourceLabel: 'Key date' },
        {
            key: 'cmp-1', name: 'Agentic Automation Summit', eventDate: '2027-01-12', endDate: '2027-01-14', category: 'campaign', categoryLabel: 'Conference', status: 'Planned',
            recordId: '701000000000001AAA', sourceLabel: 'Campaign', description: 'Three-day summit in London. Customer panel on day two.'
        }
    ],
    avgDaysToPublish: 41.6,
    publishedMeasured: 3,
    workload: {
        months: [{ label: 'Dec 2026', value: '2026-12' }, { label: 'Jan 2027', value: '2027-01' }],
        rows: [
            { key: '005C', label: 'Bridget Hanley', isQueue: false, total: 7, cells: [5, 2] },
            { key: '00GQ', label: 'Advocacy Intake', isQueue: true, total: 1, cells: [0, 1] }
        ]
    },
    byStatus: [
        g('Proposed', 'Proposed', 10),
        g('On Hold', 'On Hold', 5, { children: [g('Legal blocked', 'Legal blocked', 2), g('__none__', 'No reason', 3)] }),
        g('Published/Active', 'Published/Active', 12, { published: 12, open: 0 }),
        g('Cancelled', 'Cancelled', 2, { open: 0, children: [g('Customer declined', 'Customer declined', 2)] })
    ],
    byGeo: [g('EMEA', 'EMEA', 14), g('AMER', 'AMER', 11)],
    byIndustry: [g('Banking', 'Banking', 10), g('Healthcare', 'Healthcare', 6)],
    byGeoIndustry: [
        g('EMEA', 'EMEA', 14, { children: [g('Banking', 'Banking', 8), g('Healthcare', 'Healthcare', 2)] }),
        g('AMER', 'AMER', 11, { children: [g('Banking', 'Banking', 2)] })
    ],
    bySource: [],
    byTier: [g('Tier 1', 'Tier 1', 9), g('Tier 2', 'Tier 2', 12), g('Tier 3', 'Tier 3', 6), g('__none__', 'No tier', 2)],
    coverage: {
        available: true,
        coveredThreshold: 2,
        columns: [{ label: 'Case study', value: 'Case study' }, { label: 'Video', value: 'Video' }, { label: 'Reference call', value: 'Reference call' }],
        rows: [
            { key: 'Healthcare', label: 'Healthcare', isHero: true, total: 3, gaps: 2, cells: [
                { key: 'Healthcare|Case study', industry: 'Healthcare', actType: 'Case study', published: 1, inProgress: 2, total: 3, level: 'thin' },
                { key: 'Healthcare|Video', industry: 'Healthcare', actType: 'Video', published: 0, inProgress: 0, total: 0, level: 'gap' },
                { key: 'Healthcare|Reference call', industry: 'Healthcare', actType: 'Reference call', published: 0, inProgress: 1, total: 1, level: 'gap' }
            ] },
            { key: 'Banking', label: 'Banking', isHero: false, total: 6, gaps: 0, cells: [
                { key: 'Banking|Case study', industry: 'Banking', actType: 'Case study', published: 3, inProgress: 0, total: 3, level: 'covered' },
                { key: 'Banking|Video', industry: 'Banking', actType: 'Video', published: 2, inProgress: 0, total: 2, level: 'covered' },
                { key: 'Banking|Reference call', industry: 'Banking', actType: 'Reference call', published: 1, inProgress: 0, total: 1, level: 'thin' }
            ] }
        ]
    },
    actions: [
        { key: 'consent-a1', kind: 'consent', severity: 'high', isSuggestion: false, title: 'Confirm consent: Meridian Bank · Case study', detail: 'No consent recorded yet.', recordId: 'a01000000000001AAA', actionType: 'open', actionLabel: 'Open' },
        { key: 'queue-a2', kind: 'queue', severity: 'high', isSuggestion: false, title: 'Unassigned in Advocacy Intake: Orion Pharma · Video', detail: 'Assign an owner.', recordId: 'a01000000000002AAA', actionType: 'assign', actionLabel: 'Assign to me' },
        { key: 'coverage-Healthcare|Video', kind: 'coverage', severity: 'low', isSuggestion: true, title: 'Whitespace: no published Video in Healthcare', detail: 'Nothing in progress.', actionType: 'filter', actionLabel: 'Show Healthcare · Video', filterField: 'industry', filterValue: 'Healthcare', filterField2: 'actType', filterValue2: 'Video' },
        { key: 'gap-industry-Healthcare', kind: 'gap', severity: 'low', isSuggestion: true, title: 'No published acts in Healthcare this period', detail: 'Suggestion: prioritise one to publish.', actionType: 'filter', actionLabel: 'Show Healthcare', filterField: 'industry', filterValue: 'Healthcare' },
        {
            key: 'tier-a4', kind: 'tier', severity: 'low', isSuggestion: true, title: 'Set a Tier: Kestrel Financial · Case study', detail: 'Suggested Tier 1 (score 7 of 8).',
            recordId: 'a01000000000004AAA', actionType: 'setTier', actionLabel: 'Set Tier 1', setValue: 'Tier 1', secondaryLabel: 'Open', score: 7,
            reasons: [{ label: 'Hero industry: Banking', positive: true }, { label: 'Contact: VP, Intelligent Automation', positive: true }, { label: 'iARR', positive: true, amount: 2100000 }]
        },
        { key: 'planOwner-a5', kind: 'planOwner', severity: 'low', isSuggestion: true, title: 'Plan an owner: Kestrel Financial · Case study', detail: 'In Advocacy Team, planned for 14/01/2027 (in 5 weeks).', recordId: 'a01000000000005AAA', actionType: 'assign', actionLabel: 'Assign to me', secondaryLabel: 'Open' }
    ],
    signals: [
        { key: 'opp-1', kind: 'closedWon', source: 'Closed-won opportunity', title: 'Summit Public Services', detail: 'Expansion · won 2 Dec 2026 · no act yet', recordId: '006000000000001AAA', accountId: '001000000000001AAA', opportunityId: '006000000000001AAA', iarr: 310000, billedIarr: 250000, signalDate: '2026-12-02' },
        { key: 'act-2', kind: 'newAct', source: 'Tribble', title: 'Orion Pharma', detail: 'Case study · Proposed', recordId: 'a01000000000003AAA', accountId: '001000000000002AAA', signalDate: '2026-12-07' }
    ],
    acts: [
        { id: 'a01000000000001AAA', name: 'AOA-0001', actType: 'Case study', status: 'On Hold', statusReason: 'Legal blocked', actDate: '2026-11-12', accountId: '001000000000003AAA', accountName: 'Meridian Bank', geo: 'EMEA', industry: 'Banking', iarr: 1200000, billedIarr: 900000, ownerName: 'Bridget Hanley', ownerIsQueue: false, submitterName: 'Tom Reilly', tier: 'Tier 1' }
    ],
    matchingActs: 27,
    options: { geos: [{ label: 'EMEA', value: 'EMEA' }, { label: 'AMER', value: 'AMER' }], industries: [{ label: 'Banking', value: 'Banking' }], owners: [], submitters: [], statuses: [{ label: 'Proposed', value: 'Proposed' }], reasons: [], sources: [], tiers: [{ label: 'Tier 1', value: 'Tier 1' }, { label: 'Tier 2', value: 'Tier 2' }, { label: 'Tier 3', value: 'Tier 3' }], types: [{ label: 'Case study', value: 'Case study' }, { label: 'Video', value: 'Video' }] },
    available: { datePublished: true, tier: true, geo: true, industry: true, iarr: true, billedIarr: true, submitter: true, owner: true, statusReason: true, source: false, consent: true, actType: true, contact: true, opportunity: true, dateField: 'Date__c' },
    statusColours: { Proposed: 'default', 'On Hold': 'orange', 'Published/Active': 'green', Cancelled: 'red' },
    storyTypes: ['Case study', 'Video'],
    warnings: ['Source field (Source__c) was not found, so the parts that use it are hidden.'],
    truncated: false,
    currentUserId: '005000000000000AAA',
    today: '2026-12-09',
    timelineBasis: 'act'
};

const flush = () => new Promise((r) => setTimeout(r, 0));
const q = (el, s) => el.shadowRoot.querySelector(s);
const qa = (el, s) => [...el.shadowRoot.querySelectorAll(s)];
const lastFilters = () => JSON.parse(getCommandCentre.mock.calls[getCommandCentre.mock.calls.length - 1][0].filtersJson);

async function render() {
    getCommandCentre.mockResolvedValue(SAMPLE);
    const el = createElement('c-advocacy-command-centre', { is: AdvocacyCommandCentre });
    document.body.appendChild(el);
    await flush();
    await flush();
    return el;
}

describe('c-advocacy-command-centre', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('loads with the default period and shows the headline tiles, with iARR and Billed side by side', async () => {
        const el = await render();
        expect(lastFilters()).toEqual({ period: 'LAST_12_MONTHS' });
        const labels = qa(el, '.tile-label').map((t) => t.textContent);
        expect(labels).toEqual(['Active advocates', 'Stories in production', 'Acts this quarter', 'Open acts', 'Fatigue warnings', 'Influenced revenue']);
        expect(q(el, '.tile_money').textContent).toContain('iARR');
        expect(q(el, '.tile_money').textContent).toContain('Billed iARR');
        expect(qa(el, '.tile')[2].textContent).toContain('up 8 on last quarter (33)');
    });

    it('shows a tab per lens, skipping Source when the field is missing', async () => {
        const el = await render();
        expect(qa(el, 'button.lens-tab').map((b) => b.textContent)).toEqual(['Owner / Queue', 'Workload', 'Status', 'Tier', 'Geo & Industry', 'Coverage', 'Submitter']);
    });

    it('clicking a submitter bar filters the page, and clicking again clears it', async () => {
        const el = await render();
        qa(el, 'button.lens-tab').find((b) => b.textContent === 'Submitter').click();
        await flush();
        qa(el, 'button.bar-row')[0].click();
        await flush();
        expect(lastFilters()).toEqual({ period: 'LAST_12_MONTHS', submitterId: '005A' });
        await flush();
        qa(el, 'button.bar-row')[0].click();
        await flush();
        expect(lastFilters()).toEqual({ period: 'LAST_12_MONTHS' });
    });

    it('owner lens marks queues; status lens filters by status and reason; timeline by month; matrix by geo and industry', async () => {
        const el = await render();
        const tab = (name) => qa(el, 'button.lens-tab').find((b) => b.textContent === name);

        tab('Owner / Queue').click();
        await flush();
        expect(q(el, '.queue-badge').textContent).toBe('Queue');

        tab('Status').click();
        await flush();
        const reason = qa(el, 'button.reason-chip').find((b) => b.textContent.startsWith('Legal blocked'));
        reason.click();
        await flush();
        expect(lastFilters()).toEqual({ period: 'LAST_12_MONTHS', status: 'On Hold', statusReason: 'Legal blocked' });
        await flush();

        qa(el, 'button.month')[1].click();
        await flush();
        expect(lastFilters().month).toBe('2026-11');
        await flush();

        tab('Geo & Industry').click();
        await flush();
        const cell = qa(el, 'button.cell').find((b) => b.dataset.geo === 'EMEA' && b.dataset.industry === 'Banking');
        cell.click();
        await flush();
        expect(lastFilters()).toMatchObject({ geo: 'EMEA', industry: 'Banking' });
    });

    it('clicking a tile toggles a quick filter and shows it as a removable pill', async () => {
        const el = await render();
        qa(el, 'button.tile')[0].click(); // Stories in production
        await flush();
        expect(lastFilters().quick).toBe('stories');
        await flush();
        const pill = qa(el, 'lightning-pill').find((p) => p.label === 'Stories in production');
        expect(pill).toBeTruthy();
        pill.dispatchEvent(new CustomEvent('remove'));
        await flush();
        expect(lastFilters().quick).toBeUndefined();
    });

    it('needs action: open navigates, assign updates the owner, a suggestion applies a filter, dismiss hides', async () => {
        const el = await render();
        const buttons = () => qa(el, '.action-buttons lightning-button');
        expect(qa(el, 'li.action').length).toBe(6);
        expect(q(el, 'li.action_suggestion').textContent).toContain('Whitespace');

        buttons()[0].click();
        expect(mockNavigate).toHaveBeenCalledWith({ type: 'standard__recordPage', attributes: { recordId: 'a01000000000001AAA', actionName: 'view' } });

        buttons()[1].click();
        await flush();
        expect(updateRecord).toHaveBeenCalledWith({ fields: { Id: 'a01000000000002AAA', OwnerId: expect.any(String) } });
        await flush();

        buttons()[2].click();
        await flush();
        expect(lastFilters()).toMatchObject({ industry: 'Healthcare', actType: 'Video' });
        await flush();

        qa(el, 'li.action lightning-button-icon')[0].click();
        await flush();
        expect(qa(el, 'li.action').length).toBe(5);
    });

    it('signals: closed-won opens a new act with account and opportunity filled in', async () => {
        const el = await render();
        const create = qa(el, '.signal-buttons lightning-button').find((b) => b.label === 'Create act');
        create.click();
        const nav = mockNavigate.mock.calls[0][0];
        expect(nav.attributes).toEqual({ objectApiName: 'Act_of_Advocacy__c', actionName: 'new' });
        expect(nav.state.defaultFieldValues).toBe('Account__c=001000000000001AAA,Opportunity__c=006000000000001AAA');
        expect(q(el, '.signal-source_newAct').textContent).toBe('Tribble');
    });

    it('shows matching acts and setup notes', async () => {
        const el = await render();
        const table = q(el, 'lightning-datatable');
        expect(table.data[0].actUrl).toBe('/lightning/r/Act_of_Advocacy__c/a01000000000001AAA/view');
        expect(table.columns.map((c) => c.label)).toEqual(['Act', 'Date', 'Status', 'Reason', 'Tier', 'Account', 'Geo', 'Industry', 'Owner / Queue', 'Submitter', 'iARR', 'Billed iARR']);
        expect(q(el, '.panel-meta').textContent).toBe('Showing the 1 most recent of 27 matching acts');
        expect(q(el, '.setup').textContent).toContain('Source__c');
    });

    it('shows a clear error if the server call fails', async () => {
        getCommandCentre.mockRejectedValue({ body: { message: 'No access' } });
        const el = createElement('c-advocacy-command-centre', { is: AdvocacyCommandCentre });
        document.body.appendChild(el);
        await flush();
        await flush();
        expect(q(el, '.cc-error').textContent).toBe('No access');
    });

    it('Coverage tab shows Industry x Type with Gap / Thin / Covered, hero rows marked, and filters on click', async () => {
        const el = await render();
        qa(el, 'button.lens-tab').find((b) => b.textContent === 'Coverage').click();
        await flush();
        expect(qa(el, '.cov-table thead th').map((t) => t.textContent)).toEqual(['Industry \\ Type', 'Case study', 'Video', 'Reference call']);
        expect(q(el, '.hero-badge').textContent).toBe('Hero');
        const cells = qa(el, 'button.cov');
        expect(cells.map((c) => c.querySelector('.cov-level').textContent.trim())).toEqual(['Thin 1', 'Gap', 'Gap', 'Covered 3', 'Covered 2', 'Thin 1']);
        expect(cells[0].querySelector('.cov-note').textContent).toBe('2 in progress');
        expect(cells[1].className).toContain('cov_gap');
        cells[1].click();
        await flush();
        expect(lastFilters()).toEqual({ period: 'LAST_12_MONTHS', industry: 'Healthcare', actType: 'Video' });
        await flush();
        expect(qa(el, 'lightning-pill').map((p) => p.label)).toContain('Type: Video');
    });

    it('has a Type filter fed from Type__c values', async () => {
        const el = await render();
        const type = qa(el, 'lightning-combobox').find((c) => c.label === 'Type');
        expect(type.options.map((o) => o.label)).toEqual(['All types', 'Case study', 'Video']);
        type.dispatchEvent(new CustomEvent('change', { detail: { value: 'Video' } }));
        await flush();
        expect(lastFilters().actType).toBe('Video');
        const config = JSON.parse(getCommandCentre.mock.calls[0][0].configJson);
        expect(config.typeField).toBeUndefined();
        expect(config.heroIndustries).toBeTruthy();
    });

    it('colours the Status lens from the server and explains which types count as stories', async () => {
        const el = await render();
        qa(el, 'button.lens-tab').find((b) => b.textContent === 'Status').click();
        await flush();
        const bars = qa(el, '.status-group .bar-track span').map((b) => b.className);
        expect(bars).toEqual(['bar bar_default', 'bar bar_orange', 'bar bar_green', 'bar bar_red']);
        const stories = qa(el, 'button.tile').find((t) => t.textContent.includes('Stories in production'));
        expect(stories.title).toBe('Open acts of type: Case study, Video');
        const config = JSON.parse(getCommandCentre.mock.calls[0][0].configJson);
        expect(config.greenStatuses).toBeUndefined();
        expect(config.storyTypes).toBeUndefined();
    });

    it('owner filter offers My acts, My queues and All queues, and filters by a single queue', async () => {
        const el = await render();
        const owner = qa(el, 'lightning-combobox').find((c) => c.label === 'Owner / Queue');
        expect(owner.options.slice(0, 4).map((o) => o.label)).toEqual(['All owners and queues', 'My acts', 'My queues', 'All queues (unassigned)']);
        owner.dispatchEvent(new CustomEvent('change', { detail: { value: 'queues' } }));
        await flush();
        expect(lastFilters().ownerId).toBe('queues');
        await flush();
        expect(qa(el, 'lightning-pill').map((p) => p.label)).toContain('Owner: All queues (unassigned)');

        // clicking the queue in the Owner / Queue lens filters to that queue
        qa(el, 'button.lens-tab').find((b) => b.textContent === 'Owner / Queue').click();
        await flush();
        const queueRow = qa(el, 'button.bar-row').find((b) => b.textContent.includes('Advocacy Intake'));
        queueRow.click();
        await flush();
        expect(lastFilters().ownerId).toBe('00GQ');
    });

    it('Tier tab lists tiers in picklist order and filters by tier; Tier filter and column are shown', async () => {
        const el = await render();
        qa(el, 'button.lens-tab').find((b) => b.textContent === 'Tier').click();
        await flush();
        const rows = qa(el, 'button.bar-row');
        expect(rows.map((r) => r.querySelector('.bar-label').textContent)).toEqual(['Tier 1', 'Tier 2', 'Tier 3', 'No tier']);
        rows[0].click();
        await flush();
        expect(lastFilters()).toEqual({ period: 'LAST_12_MONTHS', tier: 'Tier 1' });
        await flush();
        expect(qa(el, 'lightning-pill').map((p) => p.label)).toContain('Tier: Tier 1');
        const tierFilter = qa(el, 'lightning-combobox').find((c) => c.label === 'Tier');
        expect(tierFilter.options.map((o) => o.label)).toEqual(['All tiers', 'Tier 1', 'Tier 2', 'Tier 3']);
        expect(q(el, 'lightning-datatable').data[0].tier).toBe('Tier 1');
    });

    it('Timeline is always shown, marks today and planned months, and switches between Act date and Date created', async () => {
        const el = await render();
        expect(qa(el, 'button.lens-tab').some((b) => b.textContent === 'Timeline')).toBe(false);
        const panel = q(el, '.timeline-panel');
        expect(panel).not.toBeNull();

        // Today marker sits between Dec 2026 (current) and Jan 2027 (future)
        const kids = [...q(el, '.months').children].map((c) => (c.classList.contains('today-marker') ? 'TODAY' : c.querySelector('button.month').dataset.value));
        expect(kids).toEqual(['2026-10', '2026-11', '2026-12', 'TODAY', '2027-01']);
        const jan = q(el, 'button.month[data-value="2027-01"]');
        expect(jan.className).toContain('month_future');
        expect([...jan.querySelectorAll('.seg')].length).toBe(1);
        expect(jan.querySelector('.seg').className).toContain('seg_planned'); // all planned
        const dec = q(el, 'button.month[data-value="2026-12"]');
        expect(dec.className).toContain('month_current');
        expect(panel.textContent).toContain('Planned (after today) (4)');
        expect(panel.textContent).toContain('2 act(s) have no Act date');

        // Switch to Date created
        const created = qa(el, 'button.basis-button').find((b) => b.textContent === 'Date created');
        expect(created.getAttribute('aria-pressed')).toBe('false');
        created.click();
        await flush();
        expect(lastFilters().timelineBasis).toBe('created');
    });

    it('lays out Timeline, then needs action beside signals, then lenses and acts', async () => {
        const el = await render();
        const order = [...q(el, '.layout').children].map((c) => c.getAttribute('aria-label') || c.className);
        expect(order).toEqual(['Timeline', 'action-row', 'Lenses', 'Matching acts']);
        const row = q(el, '.action-row');
        expect(row.querySelector('.action-col section').getAttribute('aria-label')).toBe('Needs action and suggestions');
        expect(row.querySelector('.signal-col section').getAttribute('aria-label')).toBe('Incoming signals');
    });

    it('splits needs action into All, Warnings and Suggestions tabs with counts', async () => {
        const el = await render();
        const tabs = qa(el, '.na-tab');
        expect(tabs.map((t) => t.textContent)).toEqual(['All6', 'Warnings2', 'Suggestions4']);
        expect(tabs[0].getAttribute('aria-selected')).toBe('true');
        expect(qa(el, '.na-list .action').length).toBe(6);

        tabs[1].click();
        await flush();
        const warnings = qa(el, '.na-list .action');
        expect(warnings.length).toBe(2);
        expect(warnings.every((w) => w.querySelector('.kind').textContent === 'Warning')).toBe(true);

        qa(el, '.na-tab')[2].click();
        await flush();
        const suggestions = qa(el, '.na-list .action');
        expect(suggestions.length).toBe(4);
        expect(suggestions.every((w) => w.querySelector('.kind').textContent === 'Suggestion')).toBe(true);
    });

    it('shows why a Tier is suggested and sets it in one click', async () => {
        const el = await render();
        const item = qa(el, '.na-list .action').find((li) => li.querySelector('.action-title').textContent.startsWith('Set a Tier'));
        const chips = [...item.querySelectorAll('.why')];
        expect(chips.map((c) => c.textContent)).toEqual(['Hero industry: Banking', 'Contact: VP, Intelligent Automation', 'iARR $2.1M']);
        expect(chips.every((c) => c.className.includes('why_up'))).toBe(true);
        const [setTier, open] = [...item.querySelectorAll('lightning-button')];
        expect(setTier.label).toBe('Set Tier 1');
        expect(setTier.variant).toBe('brand');
        setTier.click();
        await flush();
        expect(updateRecord).toHaveBeenCalledWith({ fields: { Id: 'a01000000000004AAA', Tier__c: 'Tier 1' } });
        open.click();
        expect(mockNavigate).toHaveBeenLastCalledWith(expect.objectContaining({ attributes: expect.objectContaining({ recordId: 'a01000000000004AAA' }) }));
    });

    it('Timeline stacks status segments in series order, with slipped in red and a legend with totals', async () => {
        const el = await render();
        const oct = q(el, 'button.month[data-value="2026-10"]');
        const segs = [...oct.querySelectorAll('.seg')];
        expect(segs.map((x) => x.title)).toEqual(['Published: 3', 'In progress: 4', 'Slipped (past date, not published): 2']);
        expect(segs[2].style.backgroundColor).toBe('rgb(186, 5, 23)');
        expect(oct.title).toContain('2 slipped (past date, not published)');
        const legend = qa(el, '.legend .legend-item').map((x) => x.textContent);
        expect(legend).toContain('Published (9)');
        expect(legend).toContain('Slipped (past date, not published) (2)');
        expect(legend).toContain('Monthly target');
    });

    it('Group by changes the stack grouping on the server; Status is the default', async () => {
        const el = await render();
        const groupBy = q(el, 'lightning-combobox.group-by');
        expect(groupBy.value).toBe('status');
        expect(groupBy.options.map((o) => o.value)).toEqual(['status', 'tier', 'type', 'industry', 'geo']);
        groupBy.dispatchEvent(new CustomEvent('change', { detail: { value: 'tier' } }));
        await flush();
        expect(lastFilters().timelineGroup).toBe('tier');
        groupBy.dispatchEvent(new CustomEvent('change', { detail: { value: 'status' } }));
        await flush();
        expect(lastFilters().timelineGroup).toBeUndefined();
    });

    it('shows fiscal quarter bands, monthly targets, key-date pins and days to publish', async () => {
        const el = await render();
        const labels = qa(el, '.month-col .q-label').map((x) => x.textContent);
        // FY starts in February and is named by its end year: Oct = Q3 FY27, Nov-Jan = Q4 FY27
        expect(labels).toEqual(['Q3 FY27', 'Q4 FY27', '', '']);
        expect(qa(el, '.month-col')[1].className).toContain('month-col_qalt');

        const oct = q(el, 'button.month[data-value="2026-10"]');
        expect(oct.querySelector('.target-mark').title).toBe('Target 10 · 1 short');
        const nov = q(el, 'button.month[data-value="2026-11"]');
        expect(nov.querySelector('.target-mark').className).toContain('target-mark_met');

        const pins = qa(el, '.pins button.pin');
        expect(pins.map((p) => p.className)).toEqual(['pin pin_event', 'pin pin_earnings', 'pin pin_campaign']);
        expect(pins[0].getAttribute('aria-label')).toContain('FUSION London');
        pins[0].click();
        expect(mockNavigate).toHaveBeenLastCalledWith(expect.objectContaining({ attributes: expect.objectContaining({ recordId: 'a0K000000000001AAA' }) }));

        expect(qa(el, '.month-col .days').map((d) => d.textContent)).toEqual(['42d', '–', '–', '–']);
        expect(q(el, '.timeline-foot').textContent).toContain('42 days on average (3 published acts)');
    });

    it('shows a hover card with name, type, dates and description for Campaign pins', async () => {
        const el = await render();
        const pin = qa(el, '.pins button.pin').find((p) => p.dataset.key === 'cmp-1');
        expect(q(el, '.pin-card')).toBeNull();
        pin.dispatchEvent(new CustomEvent('mouseenter'));
        await flush();
        const card = q(el, '.pin-card');
        expect(card.querySelector('.pin-card-name').textContent).toBe('Agentic Automation Summit');
        expect(card.querySelector('.pin-card-kind').textContent).toBe('Campaign · Conference · Planned');
        expect(card.querySelector('.pin-card-dates').textContent).toMatch(/12.*2027 – .*14.*2027/); // start – end, in the user's locale
        expect(card.querySelector('.pin-card-desc').textContent).toContain('Customer panel');
        pin.dispatchEvent(new CustomEvent('mouseleave'));
        await flush();
        expect(q(el, '.pin-card')).toBeNull();
        // Keyboard users get it on focus
        pin.dispatchEvent(new CustomEvent('focus'));
        await flush();
        expect(q(el, '.pin-card')).not.toBeNull();
    });

    it('takes pin icons from the setting (by Category or Campaign Type) and from a key date’s own Icon field', async () => {
        expect(parseIconMap('Launch = utility:announcement; Webinar = utility:video, bad = not-an-icon')).toEqual({ launch: 'utility:announcement', webinar: 'utility:video' });
        const data = JSON.parse(JSON.stringify(SAMPLE));
        data.keyDates[0].icon = 'utility:favorite';
        getCommandCentre.mockResolvedValue(data);
        const el = createElement('c-advocacy-command-centre', { is: AdvocacyCommandCentre });
        el.pinIcons = 'Conference = standard:campaign; Earnings call = utility:graph';
        document.body.appendChild(el);
        await flush();
        await flush();
        const icons = qa(el, '.pins button.pin lightning-icon').map((i) => i.iconName);
        expect(icons).toEqual(['utility:favorite', 'utility:graph', 'standard:campaign']);
        // A standard icon brings its own colour, so no coloured circle behind it
        expect(qa(el, '.pins button.pin')[2].className).toBe('pin pin_plain');
        expect(qa(el, '.legend .legend-item').map((x) => x.textContent)).toEqual(expect.arrayContaining(['FUSION / Event', 'Earnings call', 'Conference (Campaign)']));
    });

    it('hides programme-wide targets while filters are applied, and says why', async () => {
        getCommandCentre.mockResolvedValue({ ...SAMPLE, targetsApply: false });
        const el = createElement('c-advocacy-command-centre', { is: AdvocacyCommandCentre });
        document.body.appendChild(el);
        await flush();
        await flush();
        expect(q(el, '.target-mark')).toBeNull();
        expect(q(el, '.timeline-foot').textContent).toContain('hidden while filters are applied');
    });

    it('Workload tab shows open acts per owner by month and filters by owner and month on click', async () => {
        const el = await render();
        const tabs = qa(el, 'button.lens-tab').map((b) => b.textContent);
        expect(tabs.indexOf('Workload')).toBe(tabs.indexOf('Owner / Queue') + 1);
        qa(el, 'button.lens-tab').find((b) => b.textContent === 'Workload').click();
        await flush();
        const rows = qa(el, 'table.wl tbody tr');
        expect(rows.length).toBe(2);
        expect(rows[1].textContent).toContain('Queue');
        const cells = [...rows[0].querySelectorAll('button.wl-cell')];
        expect(cells[0].className).toContain('wl-cell_4');
        expect(cells[1].className).toContain('wl-cell_2');
        cells[1].click();
        await flush();
        expect(lastFilters()).toEqual(expect.objectContaining({ ownerId: '005C', month: '2027-01' }));
    });

    it('Timeline stays visible and keeps all months when a month or any lens is picked', async () => {
        const el = await render();
        q(el, 'button.month[data-value="2026-11"]').click();
        await flush();
        expect(lastFilters().month).toBe('2026-11');
        await flush();
        expect(qa(el, 'button.month').length).toBe(4);
        expect(q(el, 'button.month[data-value="2026-11"]').className).toContain('month_active');
        qa(el, 'button.lens-tab').find((b) => b.textContent === 'Tier').click();
        await flush();
        expect(q(el, '.timeline-panel')).not.toBeNull();
    });
});
