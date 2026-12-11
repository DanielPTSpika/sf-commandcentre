import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { encodeDefaultFieldValues } from 'lightning/pageReferenceUtils';
import { updateRecord } from 'lightning/uiRecordApi';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import LOCALE from '@salesforce/i18n/locale';
import CURRENCY from '@salesforce/i18n/currency';
import USER_ID from '@salesforce/user/Id';
import getCommandCentre from '@salesforce/apex/AdvocacyCommandCentreController.getCommandCentre';

const ACT_OBJECT = 'Act_of_Advocacy__c';
const NONE = '__none__';
const ACTIONS_SHOWN = 8;
const MONTHS_SHOWN = 30;
const MATRIX_COLUMNS = 6;

const PERIODS = [
    { label: 'Last 12 months', value: 'LAST_12_MONTHS' },
    { label: 'This quarter', value: 'THIS_QUARTER' },
    { label: 'Last quarter', value: 'LAST_QUARTER' },
    { label: 'This fiscal year', value: 'THIS_FY' },
    { label: 'Next 90 days', value: 'NEXT_90' },
    { label: 'All time', value: 'ALL' }
];

const QUICK_LABELS = { stories: 'Stories in production', open: 'Open acts', qtd: 'This quarter' };

// Lens → filter it sets when a row is clicked
const LENS_FILTER = { submitter: 'submitterId', owner: 'ownerId', timeline: 'month', status: 'status', geo: 'geo', industry: 'industry', source: 'source', tier: 'tier' };

const LEVEL_LABEL = { covered: 'Covered', thin: 'Thin', gap: 'Gap' };

// Owner filter shortcuts, ahead of the individual users and queues
const OWNER_SHORTCUTS = [
    { label: 'My acts', value: 'me' },
    { label: 'My queues', value: 'myqueues' },
    { label: 'All queues (unassigned)', value: 'queues' }
];

// Timeline: status segments (bottom of the stack first) and a palette for other groupings
const STATUS_SERIES_COLOUR = {
    published: '#2e844a',
    inProgress: '#0176d3',
    onHold: '#fe9339',
    slipped: '#ba0517',
    planned: 'planned',
    cancelled: '#939393'
};
const GROUP_PALETTE = ['#0176d3', '#06a59a', '#9050e9', '#e3066a', '#fe9339', '#2e844a', '#5867e8'];
const OTHER_COLOUR = '#939393';
const GROUP_OPTIONS = [
    { label: 'Status', value: 'status' },
    { label: 'Tier', value: 'tier' },
    { label: 'Type', value: 'type' },
    { label: 'Industry', value: 'industry' },
    { label: 'Geo', value: 'geo' }
];
// Pin icons: built-in per kind, overridable by the "Pin icons" setting (by Category or Campaign Type)
// and per key date by its Icon__c field.
const PIN_ICON = { event: 'utility:event', launch: 'utility:announcement', earnings: 'utility:moneybag', campaign: 'utility:campaign', other: 'utility:pin' };
export const DEFAULT_PIN_ICONS = 'FUSION / Event = utility:event; Launch = utility:announcement; Earnings call = utility:moneybag; Other = utility:pin; Campaign = utility:campaign';
const ICON_NAME = /^(utility|standard|custom|action|doctype):[a-z0-9_]+$/i;
const HOVER_WIDTH = 288;

/** "Label = utility:icon; Other label = utility:other" (also commas or new lines) → { 'label': 'utility:icon' } */
export function parseIconMap(text) {
    const map = {};
    String(text || '')
        .split(/[;\n,]/)
        .forEach((part) => {
            const i = part.lastIndexOf('=');
            if (i < 1) return;
            const label = part.slice(0, i).trim().toLowerCase();
            const icon = part.slice(i + 1).trim();
            if (label && ICON_NAME.test(icon)) map[label] = icon;
        });
    return map;
}

const SEVERITY_ICON = { high: 'utility:warning', medium: 'utility:clock', low: 'utility:info' };

function errorText(error) {
    if (!error) return 'Unknown error';
    const body = error.body;
    if (Array.isArray(body)) return body.map((e) => e.message).join(' ');
    if (body && body.output && body.output.errors && body.output.errors.length) return body.output.errors.map((e) => e.message).join(' ');
    return (body && body.message) || error.message || 'Unknown error';
}

export default class AdvocacyCommandCentre extends NavigationMixin(LightningElement) {
    @api cardTitle = 'Advocacy Command Centre';
    @api defaultPeriod = 'LAST_12_MONTHS';
    // Optional overrides. Blank (the default) = read from the Status__c and Type__c picklists.
    @api greenStatuses;
    @api orangeStatuses;
    @api redStatuses;
    @api storyTypes;
    @api fatigueMonths = 6;
    @api fatigueThreshold = 3;
    @api heroIndustries = 'Healthcare, Financial Services, Public Sector, Retail';
    @api coveredThreshold = 2;
    @api consentField = 'Consent__c';
    @api urlField = 'Content_URL__c';
    @api sourceField = 'Source__c';
    @api signalDays = 30;
    @api newActDays = 7;
    @api campaignTypes;
    @api pinIcons = DEFAULT_PIN_ICONS;
    hoverPin;
    @api fiscalYearStartMonth = 2;
    @api fiscalYearName = 'end';
    @api tierIarrHigh = 1000000;
    @api tierIarrMid = 250000;
    @api tierIarrLow = 50000;

    data;
    error;
    loading = false;
    filters = {};
    activeLens;
    showAllActions = false;
    actionTab = 'all';
    dismissed = {};
    busyKey;

    connectedCallback() {
        this.filters = { period: this.defaultPeriod || 'LAST_12_MONTHS' };
        this.load();
    }

    get config() {
        return {
            greenStatuses: this.greenStatuses,
            orangeStatuses: this.orangeStatuses,
            redStatuses: this.redStatuses,
            storyTypes: this.storyTypes,
            fatigueMonths: Number(this.fatigueMonths) || 6,
            fatigueThreshold: Number(this.fatigueThreshold) || 3,
            heroIndustries: this.heroIndustries,
            coveredThreshold: Number(this.coveredThreshold) || 2,
            consentField: this.consentField,
            urlField: this.urlField,
            sourceField: this.sourceField,
            signalDays: Number(this.signalDays) || 30,
            newActDays: Number(this.newActDays) || 7,
            campaignTypes: this.campaignTypes,
            fiscalYearStartMonth: Number(this.fiscalYearStartMonth) || 0,
            fiscalYearName: this.fiscalYearName === 'start' ? 'start' : 'end',
            tierIarrHigh: Number(this.tierIarrHigh) || 1000000,
            tierIarrMid: Number(this.tierIarrMid) || 250000,
            tierIarrLow: Number(this.tierIarrLow) || 50000
        };
    }

    async load() {
        this.loading = true;
        try {
            this.data = await getCommandCentre({ filtersJson: JSON.stringify(this.filters), configJson: JSON.stringify(this.config) });
            this.error = undefined;
            if (!this.activeLens || !this.lensTabs.some((t) => t.key === this.activeLens)) {
                this.activeLens = this.lensTabs.length ? this.lensTabs[0].key : null;
            }
        } catch (e) {
            this.error = e;
        } finally {
            this.loading = false;
        }
    }

    // ------------------------------------------------------------ formatting

    get moneyFormat() {
        try {
            return new Intl.NumberFormat(LOCALE, { style: 'currency', currency: CURRENCY || 'USD', notation: 'compact', maximumFractionDigits: 1 });
        } catch (e) {
            return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
        }
    }

    money(value, available) {
        if (!available) return '—';
        return this.moneyFormat.format(Number(value) || 0);
    }

    get dateFormat() {
        return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    }

    /** Colour worked out on the server from the Status__c picklist (or the override settings). */
    colourOf(status) {
        const map = (this.data && this.data.statusColours) || {};
        return map[status] || 'default';
    }

    // ------------------------------------------------------------ state

    get isFirstLoad() {
        return !this.data && !this.error;
    }

    get errorMessage() {
        return this.error ? errorText(this.error) : null;
    }

    get available() {
        return (this.data && this.data.available) || {};
    }

    get showMoney() {
        return !!(this.available.iarr || this.available.billedIarr);
    }

    get warnings() {
        return this.data && this.data.warnings && this.data.warnings.length ? this.data.warnings : null;
    }

    // ------------------------------------------------------------ filters

    optionList(list, allLabel) {
        return [{ label: allLabel, value: '' }, ...(list || []).map((o) => ({ label: o.label, value: o.value }))];
    }

    get periodOptions() {
        return PERIODS;
    }

    get geoOptions() {
        return this.optionList(this.data && this.data.options.geos, 'All geos');
    }

    get industryOptions() {
        return this.optionList(this.data && this.data.options.industries, 'All industries');
    }

    get ownerOptions() {
        const list = this.optionList(this.data && this.data.options.owners, 'All owners and queues');
        list.splice(1, 0, ...OWNER_SHORTCUTS);
        return list;
    }

    get submitterOptions() {
        return this.optionList(this.data && this.data.options.submitters, 'All submitters');
    }

    get typeOptions() {
        return this.optionList(this.data && this.data.options.types, 'All types');
    }

    get tierOptions() {
        return this.optionList(this.data && this.data.options.tiers, 'All tiers');
    }

    get statusOptions() {
        return this.optionList(this.data && this.data.options.statuses, 'All statuses');
    }

    get filterValues() {
        const f = this.filters;
        return {
            period: f.period || 'LAST_12_MONTHS',
            geo: f.geo || '',
            industry: f.industry || '',
            ownerId: f.ownerId || '',
            submitterId: f.submitterId || '',
            actType: f.actType || '',
            tier: f.tier || '',
            status: f.status || ''
        };
    }

    setFilter(changes) {
        this.filters = { ...this.filters, ...changes };
        Object.keys(this.filters).forEach((k) => {
            if (this.filters[k] === '' || this.filters[k] === null || this.filters[k] === undefined) delete this.filters[k];
        });
        this.load();
    }

    handleFilterChange(event) {
        const field = event.target.dataset.field;
        const changes = { [field]: event.detail.value };
        if (field === 'status') changes.statusReason = '';
        this.setFilter(changes);
    }

    get activeFilters() {
        const f = this.filters;
        const opts = (this.data && this.data.options) || {};
        const find = (list, v) => {
            if (v === NONE) return 'None';
            const o = (list || []).find((x) => x.value === v);
            return o ? o.label : v;
        };
        const pills = [];
        if (f.geo) pills.push({ key: 'geo', label: `Geo: ${find(opts.geos, f.geo)}` });
        if (f.industry) pills.push({ key: 'industry', label: `Industry: ${find(opts.industries, f.industry)}` });
        if (f.ownerId) {
            const shortcut = OWNER_SHORTCUTS.find((o) => o.value === f.ownerId);
            pills.push({ key: 'ownerId', label: `Owner: ${shortcut ? shortcut.label : find(opts.owners, f.ownerId)}` });
        }
        if (f.submitterId) pills.push({ key: 'submitterId', label: `Submitter: ${find(opts.submitters, f.submitterId)}` });
        if (f.actType) pills.push({ key: 'actType', label: `Type: ${f.actType === NONE ? 'None' : find(opts.types, f.actType)}` });
        if (f.tier) pills.push({ key: 'tier', label: `Tier: ${f.tier === NONE ? 'None' : find(opts.tiers, f.tier)}` });
        if (f.status) pills.push({ key: 'status', label: `Status: ${find(opts.statuses, f.status)}` });
        if (f.statusReason) pills.push({ key: 'statusReason', label: `Reason: ${f.statusReason === NONE ? 'None' : f.statusReason}` });
        if (f.source) pills.push({ key: 'source', label: `Source: ${f.source === NONE ? 'None' : f.source}` });
        if (f.month) pills.push({ key: 'month', label: `Month: ${this.monthLabel(f.month)}` });
        if (f.quick) pills.push({ key: 'quick', label: QUICK_LABELS[f.quick] });
        return pills;
    }

    get hasActiveFilters() {
        return this.activeFilters.length > 0;
    }

    monthLabel(key) {
        if (key === NONE) return 'No date';
        const [y, m] = key.split('-').map(Number);
        return new Intl.DateTimeFormat(LOCALE, { month: 'short', year: 'numeric' }).format(new Date(y, m - 1, 1));
    }

    handleRemoveFilter(event) {
        const key = event.target.name;
        const changes = { [key]: '' };
        if (key === 'status') changes.statusReason = '';
        this.setFilter(changes);
    }

    handleClearFilters() {
        this.filters = { period: this.filters.period };
        this.load();
    }

    handleRefresh() {
        this.load();
    }

    // ------------------------------------------------------------ headline metrics

    get tiles() {
        if (!this.data) return [];
        const k = this.data.kpis;
        const q = this.filters.quick;
        const tile = (key, label, value, sub, quick, title) => ({
            key,
            label,
            value,
            sub,
            quick,
            title: title || '',
            clickable: !!quick,
            pressed: quick && q === quick ? 'true' : 'false',
            className: `tile${quick ? ' tile_clickable' : ''}${quick && q === quick ? ' tile_active' : ''}`
        });
        const diff = k.actsThisQuarter - k.actsLastQuarter;
        const trend = diff === 0 ? 'same as' : diff > 0 ? `up ${diff} on` : `down ${Math.abs(diff)} on`;
        return [
            tile('advocates', 'Active advocates', k.activeAdvocates, 'Contacts with an act in the last 12 months'),
            tile('stories', 'Stories in production', k.storiesInProduction, `${k.storiesDueThisMonth} due this month`, 'stories', this.storyTypesNote),
            tile('qtd', 'Acts this quarter', k.actsThisQuarter, `${trend} last quarter (${k.actsLastQuarter})`, 'qtd'),
            tile('open', 'Open acts', k.openActs, `${k.openPastDate} past their date`, 'open'),
            tile('fatigue', 'Fatigue warnings', k.fatiguedContacts, `Contacts asked ${this.fatigueThreshold}+ times in ${this.fatigueMonths} months`)
        ];
    }

    get storyTypesNote() {
        const types = (this.data && this.data.storyTypes) || [];
        return types.length ? `Open acts of type: ${types.join(', ')}` : 'No Type__c values look like stories. Set Story types in the component settings.';
    }

    get moneyTile() {
        if (!this.data) return null;
        const k = this.data.kpis;
        return {
            iarr: this.money(k.influencedIarr, this.available.iarr),
            billed: this.money(k.influencedBilledIarr, this.available.billedIarr),
            sub: `${k.influencedAccounts} accounts with an act in the last 12 months`
        };
    }

    handleTileClick(event) {
        const quick = event.currentTarget.dataset.quick;
        if (!quick) return;
        this.setFilter({ quick: this.filters.quick === quick ? '' : quick });
    }

    // ------------------------------------------------------------ lenses

    get lensTabs() {
        const a = this.available;
        const tabs = [];
        if (a.owner) tabs.push({ key: 'owner', label: 'Owner / Queue' });
        if (a.owner && this.data && this.data.workload && this.data.workload.rows && this.data.workload.rows.length) tabs.push({ key: 'workload', label: 'Workload' });
        tabs.push({ key: 'status', label: 'Status' });
        if (a.tier) tabs.push({ key: 'tier', label: 'Tier' });
        if (a.geo || a.industry) tabs.push({ key: 'geo', label: 'Geo & Industry' });
        if (this.data && this.data.coverage && this.data.coverage.available) tabs.push({ key: 'coverage', label: 'Coverage' });
        if (a.source) tabs.push({ key: 'source', label: 'Source' });
        if (a.submitter) tabs.push({ key: 'submitter', label: 'Submitter' });
        return tabs.map((t) => ({
            ...t,
            selected: t.key === this.activeLens ? 'true' : 'false',
            tabIndex: t.key === this.activeLens ? '0' : '-1',
            className: `lens-tab${t.key === this.activeLens ? ' lens-tab_active' : ''}`
        }));
    }

    handleLensTab(event) {
        this.activeLens = event.currentTarget.dataset.key;
    }

    handleLensKeydown(event) {
        const keys = ['ArrowRight', 'ArrowLeft'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const tabs = this.lensTabs;
        const i = tabs.findIndex((t) => t.key === this.activeLens);
        const next = event.key === 'ArrowRight' ? (i + 1) % tabs.length : (i - 1 + tabs.length) % tabs.length;
        this.activeLens = tabs[next].key;
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const el = this.template.querySelector(`button.lens-tab[data-key="${this.activeLens}"]`);
            if (el) el.focus();
        });
    }

    get isSubmitterLens() {
        return this.activeLens === 'submitter';
    }
    get isOwnerLens() {
        return this.activeLens === 'owner';
    }
    get isWorkloadLens() {
        return this.activeLens === 'workload';
    }
    get isStatusLens() {
        return this.activeLens === 'status';
    }
    get isGeoLens() {
        return this.activeLens === 'geo';
    }
    get isTierLens() {
        return this.activeLens === 'tier';
    }
    get isCoverageLens() {
        return this.activeLens === 'coverage';
    }
    get isSourceLens() {
        return this.activeLens === 'source';
    }

    barRows(groups, lens) {
        const list = groups || [];
        const max = Math.max(1, ...list.map((g) => g.count));
        const field = LENS_FILTER[lens];
        return list.map((g) => {
            const active = this.filters[field] === g.key;
            return {
                key: `${lens}-${g.key}`,
                value: g.key,
                lens,
                label: g.label,
                count: g.count,
                published: g.published,
                open: g.open,
                isQueue: g.isQueue,
                accounts: g.accountCount,
                iarr: this.money(g.iarr, this.available.iarr),
                billed: this.money(g.billedIarr, this.available.billedIarr),
                barStyle: `width:${Math.round((g.count / max) * 100)}%`,
                className: `bar-row${active ? ' bar-row_active' : ''}`,
                pressed: active ? 'true' : 'false',
                assistive: `${g.label}: ${g.count} acts, ${g.published} published, ${g.open} open. Click to filter.`
            };
        });
    }

    get submitterRows() {
        return this.barRows(this.data && this.data.bySubmitter, 'submitter');
    }
    get ownerRows() {
        return this.barRows(this.data && this.data.byOwner, 'owner');
    }
    get tierRows() {
        return this.barRows(this.data && this.data.byTier, 'tier');
    }
    get sourceRows() {
        return this.barRows(this.data && this.data.bySource, 'source');
    }
    get geoRows() {
        return this.barRows(this.data && this.data.byGeo, 'geo');
    }
    get industryRows() {
        return this.barRows(this.data && this.data.byIndustry, 'industry');
    }

    get statusRows() {
        const list = (this.data && this.data.byStatus) || [];
        const max = Math.max(1, ...list.map((g) => g.count));
        return list.map((g) => {
            const colour = this.colourOf(g.key);
            const active = this.filters.status === g.key && !this.filters.statusReason;
            return {
                key: `status-${g.key}`,
                value: g.key,
                label: g.label,
                count: g.count,
                iarr: this.money(g.iarr, this.available.iarr),
                billed: this.money(g.billedIarr, this.available.billedIarr),
                barStyle: `width:${Math.round((g.count / max) * 100)}%`,
                barClass: `bar bar_${colour}`,
                className: `bar-row${active ? ' bar-row_active' : ''}`,
                pressed: active ? 'true' : 'false',
                assistive: `${g.label}: ${g.count} acts. Click to filter.`,
                reasons: (g.children || [])
                    .filter((c) => c.key !== NONE || (g.children || []).length > 1)
                    .map((c) => {
                        const on = this.filters.status === g.key && this.filters.statusReason === c.key;
                        return {
                            key: `reason-${g.key}-${c.key}`,
                            status: g.key,
                            value: c.key,
                            label: c.label,
                            count: c.count,
                            className: `reason-chip${on ? ' reason-chip_active' : ''}`,
                            pressed: on ? 'true' : 'false'
                        };
                    }),
                hasReasons: (g.children || []).some((c) => c.key !== NONE)
            };
        });
    }

    // ------------------------------------------------------------ timeline (always visible)

    get timelineBasis() {
        return (this.data && this.data.timelineBasis) || 'act';
    }

    get basisButtons() {
        const basis = this.timelineBasis;
        return [
            { key: 'act', label: 'Act date', pressed: basis === 'act' ? 'true' : 'false' },
            { key: 'created', label: 'Date created', pressed: basis === 'created' ? 'true' : 'false' }
        ].map((b) => ({ ...b, className: `basis-button${b.pressed === 'true' ? ' basis-button_on' : ''}` }));
    }

    handleBasis(event) {
        const basis = event.currentTarget.dataset.basis;
        if (basis === this.timelineBasis) return;
        // Month keys differ between the two dates, so a picked month is cleared too.
        this.setFilter({ timelineBasis: basis === 'created' ? 'created' : '', month: '' });
    }

    get currentMonthKey() {
        const today = this.data && this.data.today;
        if (today) return today.slice(0, 7);
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }

    // Group by: the stack inside each month
    get timelineGroup() {
        return (this.data && this.data.timelineGroup) || 'status';
    }

    get groupOptions() {
        const a = this.available;
        return GROUP_OPTIONS.filter((o) => {
            if (o.value === 'tier') return !!a.tier;
            if (o.value === 'type') return !!a.actType;
            if (o.value === 'industry') return !!a.industry;
            if (o.value === 'geo') return !!a.geo;
            return true;
        });
    }

    handleGroupChange(event) {
        const value = event.detail.value;
        this.setFilter({ timelineGroup: value === 'status' ? '' : value });
    }

    get isStatusGrouping() {
        return this.timelineGroup === 'status';
    }

    /** Series in stack order (bottom first), each with its colour. */
    get seriesList() {
        const series = (this.data && this.data.timelineSeries) || [];
        const byStatus = this.isStatusGrouping;
        let p = 0;
        return series.map((o) => {
            let colour;
            if (byStatus) colour = STATUS_SERIES_COLOUR[o.value] || OTHER_COLOUR;
            else if (o.value === 'Other' || o.value === NONE) colour = OTHER_COLOUR;
            else colour = GROUP_PALETTE[p++ % GROUP_PALETTE.length];
            const planned = colour === 'planned';
            return {
                key: o.value,
                label: o.label,
                planned,
                colour,
                swatchClass: `swatch${planned ? ' swatch_planned' : ''}`,
                swatchStyle: planned ? '' : `background:${colour}`
            };
        });
    }

    get seriesTotals() {
        const totals = {};
        ((this.data && this.data.byMonth) || []).forEach((g) => {
            (g.children || []).forEach((c) => {
                totals[c.key] = (totals[c.key] || 0) + c.count;
            });
        });
        return totals;
    }

    get legendItems() {
        const totals = this.seriesTotals;
        return this.seriesList.map((s) => ({ ...s, legendKey: `legend-${s.key}`, total: totals[s.key] || 0 }));
    }

    // Fiscal quarters: from the component's fiscal year setting (default Feb-Jan, named by end year), else the org's
    fiscalQuarter(key) {
        const [y, m] = key.split('-').map(Number);
        const start = (this.data && this.data.fyStartMonth) || 1;
        const startYear = m >= start ? y : y - 1;
        const named = start === 1 || (this.data && this.data.fyNamedByStartYear) ? startYear : startYear + 1;
        const q = Math.floor(((m - start + 12) % 12) / 3) + 1;
        return { q, fy: named, id: `${named}-${q}`, label: `Q${q} FY${String(named).slice(-2)}` };
    }

    get showTargets() {
        return !!(this.data && this.data.targetsApply && this.data.hasTargets);
    }

    get targetsHiddenNote() {
        return !!(this.data && this.data.hasTargets && !this.data.targetsApply);
    }

    get showDaysToPublish() {
        return !!this.available.datePublished;
    }

    get overallDaysToPublish() {
        const d = this.data;
        if (!d || d.avgDaysToPublish === null || d.avgDaysToPublish === undefined) return null;
        return `${Math.round(d.avgDaysToPublish)} days on average (${d.publishedMeasured} published act${d.publishedMeasured === 1 ? '' : 's'})`;
    }

    get iconMap() {
        return { ...parseIconMap(DEFAULT_PIN_ICONS), ...parseIconMap(this.pinIcons) };
    }

    /** Icon for a pin: the key date's own Icon__c, then the setting for its Category or Campaign Type, then its kind. */
    pinIcon(k) {
        if (k.icon && ICON_NAME.test(k.icon)) return k.icon;
        const map = this.iconMap;
        const label = (k.categoryLabel || '').toLowerCase();
        if (map[label]) return map[label];
        if (k.category === 'campaign' && map.campaign) return map.campaign;
        if (map[k.category]) return map[k.category];
        return PIN_ICON[k.category] || PIN_ICON.other;
    }

    pinClass(k, icon) {
        const cat = PIN_ICON[k.category] ? k.category : 'other';
        // Utility icons sit on a coloured circle; standard/custom icons bring their own colour.
        return icon.startsWith('utility:') ? `pin pin_${cat}` : 'pin pin_plain';
    }

    dayText(value) {
        return value ? this.dateFormat.format(new Date(`${value}T00:00:00`)) : '';
    }

    get pinIndex() {
        const index = {};
        ((this.data && this.data.keyDates) || []).forEach((k) => {
            if (!k.eventDate) return;
            const icon = this.pinIcon(k);
            const isCampaign = k.sourceLabel === 'Campaign';
            const start = this.dayText(k.eventDate);
            const end = k.endDate && k.endDate !== k.eventDate ? this.dayText(k.endDate) : '';
            const kind = isCampaign ? ['Campaign', k.categoryLabel !== 'Campaign' ? k.categoryLabel : null, k.status].filter(Boolean).join(' · ') : `Key date · ${k.categoryLabel || 'Other'}`;
            index[k.key] = {
                key: k.key,
                month: String(k.eventDate).slice(0, 7),
                recordId: k.recordId,
                icon,
                className: this.pinClass(k, icon),
                name: k.name,
                kind,
                dates: end ? `${start} – ${end}` : start,
                description: k.description || '',
                hasDescription: !!k.description,
                label: `${k.name}, ${kind}, ${end ? `${start} to ${end}` : start}${k.description ? `. ${k.description}` : ''}`,
                legendLabel: isCampaign ? (k.categoryLabel && k.categoryLabel !== 'Campaign' ? `${k.categoryLabel} (Campaign)` : 'Campaign') : k.categoryLabel || 'Other'
            };
        });
        return index;
    }

    get pinsByMonth() {
        const map = {};
        Object.values(this.pinIndex).forEach((p) => {
            (map[p.month] = map[p.month] || []).push(p);
        });
        return map;
    }

    get pinLegend() {
        const seen = new Map();
        Object.values(this.pinIndex).forEach((p) => {
            const id = `${p.legendLabel}|${p.icon}`;
            if (!seen.has(id)) seen.set(id, { key: `pin-legend-${id}`, icon: p.icon, label: p.legendLabel, className: p.className });
        });
        return [...seen.values()].slice(0, 8);
    }

    // Hover card for pins: richer than a tooltip, and placed inside the Timeline panel so the
    // scrolling month row doesn't clip it.
    handlePinEnter(event) {
        const pin = this.pinIndex[event.currentTarget.dataset.key];
        if (!pin) return;
        const panel = this.template.querySelector('.timeline-panel');
        let left = 0;
        let top = 0;
        if (panel) {
            const pr = panel.getBoundingClientRect();
            const r = event.currentTarget.getBoundingClientRect();
            left = Math.max(8, Math.min(r.left + r.width / 2 - pr.left - HOVER_WIDTH / 2, pr.width - HOVER_WIDTH - 8));
            top = r.bottom - pr.top + 6;
        }
        this.hoverPin = { ...pin, style: `left:${Math.round(left)}px;top:${Math.round(top)}px;width:${HOVER_WIDTH}px` };
    }

    handlePinLeave() {
        this.hoverPin = null;
    }

    get hasPins() {
        return this.pinLegend.length > 0;
    }

    get timelineColumns() {
        const list = ((this.data && this.data.byMonth) || []).filter((g) => g.key !== NONE).slice(-MONTHS_SHOWN);
        const showTargets = this.showTargets;
        const max = Math.max(1, ...list.map((g) => Math.max(g.count, showTargets && g.target ? g.target : 0)));
        const current = this.currentMonthKey;
        const series = this.seriesList;
        const byStatus = this.isStatusGrouping;
        const pins = this.pinsByMonth;
        const showDays = this.showDaysToPublish;
        const cols = [];
        let markerPlaced = false;
        let lastQuarter = null;
        let quarterIndex = 0;
        list.forEach((g) => {
            if (!markerPlaced && g.key > current) {
                cols.push({ key: 'today-marker', isMarker: true });
                markerPlaced = true;
            }
            const isFutureMonth = g.key > current;
            const active = this.filters.month === g.key;
            const [mon, year] = g.label.split(' ');

            const fq = this.fiscalQuarter(g.key);
            const quarterStart = fq.id !== lastQuarter;
            if (quarterStart && lastQuarter !== null) quarterIndex++;
            lastQuarter = fq.id;

            const counts = {};
            (g.children || []).forEach((c) => {
                counts[c.key] = c.count;
            });
            const segments = series
                .filter((s) => counts[s.key] > 0)
                .map((s) => {
                    const hatched = s.planned || (!byStatus && isFutureMonth);
                    return {
                        key: `${g.key}-${s.key}`,
                        className: `seg${hatched ? ' seg_planned' : ''}`,
                        style: `height:${((counts[s.key] / max) * 100).toFixed(2)}%;${s.planned ? '' : `background-color:${s.colour};`}`,
                        title: `${s.label}: ${counts[s.key]}`
                    };
                });
            const parts = series.filter((s) => counts[s.key] > 0).map((s) => `${counts[s.key]} ${s.label.toLowerCase()}`);

            const target = showTargets && g.target ? g.target : null;
            const days = g.avgDaysToPublish === null || g.avgDaysToPublish === undefined ? null : Math.round(g.avgDaysToPublish);
            const monthPins = pins[g.key] || [];

            cols.push({
                key: `month-${g.key}`,
                isMarker: false,
                value: g.key,
                label: mon,
                year,
                count: g.count,
                segments,
                hasTarget: target !== null,
                target,
                targetStyle: target !== null ? `bottom:${((target / max) * 100).toFixed(2)}%` : '',
                targetClass: `target-mark${target !== null && g.count >= target ? ' target-mark_met' : ''}`,
                targetTitle: target !== null ? `Target ${target} · ${g.count >= target ? 'met' : `${target - g.count} short`}` : '',
                quarterLabel: quarterStart ? fq.label : '',
                colClass: `month-col${quarterIndex % 2 ? ' month-col_qalt' : ''}${quarterStart ? ' month-col_qstart' : ''}`,
                pins: monthPins,
                hasPins: monthPins.length > 0,
                showDays,
                days: days === null ? '–' : `${days}d`,
                daysTitle: days === null ? 'No acts published this month' : `${g.publishedThisMonth} published this month, ${days} days from created to published on average`,
                className: `month${isFutureMonth ? ' month_future' : ''}${g.key === current ? ' month_current' : ''}${active ? ' month_active' : ''}`,
                pressed: active ? 'true' : 'false',
                title: `${g.label}: ${g.count} act${g.count === 1 ? '' : 's'}${parts.length ? ` (${parts.join(', ')})` : ''}${target !== null ? ` · target ${target}` : ''} · iARR ${this.money(g.iarr, this.available.iarr)} · Billed ${this.money(g.billedIarr, this.available.billedIarr)}`
            });
        });
        // Today sits after the last month when nothing is planned yet.
        if (!markerPlaced && list.length && list[list.length - 1].key <= current) cols.push({ key: 'today-marker', isMarker: true });
        return cols;
    }

    handlePinClick(event) {
        event.stopPropagation();
        const id = event.currentTarget.dataset.id;
        if (id) this.openRecord(id);
    }

    handleAddKeyDate() {
        this[NavigationMixin.Navigate]({ type: 'standard__objectPage', attributes: { objectApiName: 'Advocacy_Key_Date__c', actionName: 'new' } });
    }

    handleAddTarget() {
        this[NavigationMixin.Navigate]({ type: 'standard__objectPage', attributes: { objectApiName: 'Advocacy_Target__c', actionName: 'list' }, state: { filterName: 'Recent' } });
    }

    // ------------------------------------------------------------ workload (open acts per owner, next 6 months)

    get workload() {
        const w = this.data && this.data.workload;
        if (!w || !w.rows || !w.rows.length) return null;
        const months = w.months || [];
        const max = Math.max(1, ...w.rows.map((r) => Math.max(...(r.cells || [0]))));
        const current = this.currentMonthKey;
        return {
            months: months.map((m) => ({ key: `wl-h-${m.value}`, label: m.label, isCurrent: m.value === current })),
            rows: w.rows.map((r) => ({
                key: `wl-${r.key}`,
                label: r.label,
                isQueue: r.isQueue,
                total: r.total,
                cells: (r.cells || []).map((n, i) => {
                    const month = months[i] ? months[i].value : '';
                    const active = this.filters.ownerId === r.key && this.filters.month === month;
                    const level = n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4));
                    return {
                        key: `wl-${r.key}-${i}`,
                        owner: r.key,
                        month,
                        count: n || '',
                        className: `wl-cell wl-cell_${level}${active ? ' wl-cell_active' : ''}`,
                        pressed: active ? 'true' : 'false',
                        title: `${r.label} · ${months[i] ? months[i].label : ''}: ${n} open act${n === 1 ? '' : 's'}`
                    };
                })
            }))
        };
    }

    handleWorkloadClick(event) {
        const { owner, month } = event.currentTarget.dataset;
        const same = this.filters.ownerId === owner && this.filters.month === month;
        // Workload is counted by Act date, so the month filter goes back to the Act date basis.
        this.setFilter(same ? { ownerId: '', month: '' } : { ownerId: owner, month, timelineBasis: '' });
    }

    get hasTimeline() {
        return this.timelineColumns.some((c) => !c.isMarker);
    }

    get plannedTotal() {
        return ((this.data && this.data.byMonth) || []).reduce((n, g) => n + (g.future || 0), 0);
    }

    get showUndatedNote() {
        return this.timelineBasis === 'act' && this.undatedCount > 0;
    }

    get undatedCount() {
        const g = ((this.data && this.data.byMonth) || []).find((x) => x.key === NONE);
        return g ? g.count : 0;
    }

    get matrix() {
        const geos = (this.data && this.data.byGeoIndustry) || [];
        if (!geos.length) return null;
        const industries = ((this.data && this.data.byIndustry) || []).slice(0, MATRIX_COLUMNS);
        const max = Math.max(1, ...geos.flatMap((g) => (g.children || []).map((c) => c.count)));
        return {
            columns: industries.map((i) => ({ key: i.key, label: i.label })),
            rows: geos.map((g) => ({
                key: g.key,
                label: g.label,
                cells: industries.map((i) => {
                    const c = (g.children || []).find((x) => x.key === i.key);
                    const n = c ? c.count : 0;
                    const level = n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4));
                    const active = this.filters.geo === g.key && this.filters.industry === i.key;
                    return {
                        key: `${g.key}|${i.key}`,
                        geo: g.key,
                        industry: i.key,
                        count: n,
                        published: c ? c.published : 0,
                        className: `cell cell_${level}${active ? ' cell_active' : ''}`,
                        title: `${g.label} · ${i.label}: ${n} acts${c ? `, ${c.published} published` : ''}`
                    };
                })
            }))
        };
    }

    get coverage() {
        const cov = this.data && this.data.coverage;
        if (!cov || !cov.available) return null;
        const f = this.filters;
        return {
            threshold: cov.coveredThreshold,
            columns: cov.columns.map((c) => ({ key: c.value, label: c.label })),
            hasRows: cov.rows.length > 0,
            rows: cov.rows.map((r) => ({
                key: r.key,
                label: r.label,
                isHero: r.isHero,
                summary: `${r.gaps} gap${r.gaps === 1 ? '' : 's'}`,
                rowClass: r.isHero ? 'cov-row cov-row_hero' : 'cov-row',
                cells: r.cells.map((c) => {
                    const active = f.industry === c.industry && f.actType === c.actType;
                    const typeLabel = (cov.columns.find((x) => x.value === c.actType) || {}).label || c.actType;
                    return {
                        key: c.key,
                        industry: c.industry,
                        actType: c.actType,
                        level: LEVEL_LABEL[c.level],
                        count: c.published > 0 ? String(c.published) : '',
                        note: c.inProgress > 0 ? `${c.inProgress} in progress` : '',
                        className: `cov cov_${c.level}${active ? ' cov_active' : ''}`,
                        pressed: active ? 'true' : 'false',
                        title: `${r.label} · ${typeLabel}: ${LEVEL_LABEL[c.level]} – ${c.published} published, ${c.inProgress} in progress`
                    };
                })
            }))
        };
    }

    get coverageLegend() {
        const t = this.coverage ? this.coverage.threshold : 2;
        const thin = t - 1 <= 1 ? '1' : `1–${t - 1}`;
        return `Covered: ${t}+ published · Thin: ${thin} published · Gap: none published. Counts are published acts in the period; cancelled acts are left out.`;
    }

    handleCoverageClick(event) {
        const { industry, type } = event.currentTarget.dataset;
        const same = this.filters.industry === industry && this.filters.actType === type;
        this.setFilter({ industry: same ? '' : industry, actType: same ? '' : type });
    }

    handleBarClick(event) {
        const { lens, value } = event.currentTarget.dataset;
        const field = LENS_FILTER[lens];
        const changes = { [field]: this.filters[field] === value ? '' : value };
        if (lens === 'status') changes.statusReason = '';
        this.setFilter(changes);
    }

    handleReasonClick(event) {
        const { status, value } = event.currentTarget.dataset;
        const same = this.filters.status === status && this.filters.statusReason === value;
        this.setFilter({ status: same ? '' : status, statusReason: same ? '' : value });
    }

    handleMonthClick(event) {
        const value = event.currentTarget.dataset.value;
        this.setFilter({ month: this.filters.month === value ? '' : value });
    }

    handleCellClick(event) {
        const { geo, industry } = event.currentTarget.dataset;
        const same = this.filters.geo === geo && this.filters.industry === industry;
        this.setFilter({ geo: same ? '' : geo, industry: same ? '' : industry });
    }

    // ------------------------------------------------------------ acts list

    get actRows() {
        const rows = (this.data && this.data.acts) || [];
        return rows.map((r) => ({
            ...r,
            actUrl: `/lightning/r/${ACT_OBJECT}/${r.id}/view`,
            accountUrl: r.accountId ? `/lightning/r/Account/${r.accountId}/view` : null,
            actLabel: r.actType ? `${r.name} · ${r.actType}` : r.name,
            ownerLabel: r.ownerIsQueue ? `${r.ownerName} (queue)` : r.ownerName
        }));
    }

    get actColumns() {
        const a = this.available;
        const cols = [
            { label: 'Act', fieldName: 'actUrl', type: 'url', typeAttributes: { label: { fieldName: 'actLabel' } }, wrapText: true, initialWidth: 220 },
            { label: 'Date', fieldName: 'actDate', type: 'date-local', typeAttributes: { day: 'numeric', month: 'short', year: 'numeric' }, initialWidth: 120 },
            { label: 'Status', fieldName: 'status', initialWidth: 130 }
        ];
        if (a.statusReason) cols.push({ label: 'Reason', fieldName: 'statusReason', initialWidth: 140 });
        if (a.tier) cols.push({ label: 'Tier', fieldName: 'tier', initialWidth: 90 });
        cols.push({ label: 'Account', fieldName: 'accountUrl', type: 'url', typeAttributes: { label: { fieldName: 'accountName' } }, initialWidth: 180 });
        if (a.geo) cols.push({ label: 'Geo', fieldName: 'geo', initialWidth: 90 });
        if (a.industry) cols.push({ label: 'Industry', fieldName: 'industry', initialWidth: 140 });
        if (a.owner) cols.push({ label: 'Owner / Queue', fieldName: 'ownerLabel', initialWidth: 160 });
        if (a.submitter) cols.push({ label: 'Submitter', fieldName: 'submitterName', initialWidth: 140 });
        if (a.iarr) cols.push({ label: 'iARR', fieldName: 'iarr', type: 'currency', typeAttributes: { currencyCode: CURRENCY, maximumFractionDigits: 0 }, initialWidth: 120 });
        if (a.billedIarr) cols.push({ label: 'Billed iARR', fieldName: 'billedIarr', type: 'currency', typeAttributes: { currencyCode: CURRENCY, maximumFractionDigits: 0 }, initialWidth: 120 });
        return cols;
    }

    get hasActs() {
        return this.actRows.length > 0;
    }

    get actsSummary() {
        if (!this.data) return '';
        const n = this.data.matchingActs;
        const shown = this.actRows.length;
        return shown < n ? `Showing the ${shown} most recent of ${n} matching acts` : `${n} matching act${n === 1 ? '' : 's'}`;
    }

    // ------------------------------------------------------------ needs action & suggestions

    get allActions() {
        return ((this.data && this.data.actions) || []).filter((a) => !this.dismissed[a.key]);
    }

    /** Items in the selected tab: all, warnings (to-dos) or suggestions. */
    get tabActions() {
        const all = this.allActions;
        if (this.actionTab === 'warnings') return all.filter((a) => !a.isSuggestion);
        if (this.actionTab === 'suggestions') return all.filter((a) => a.isSuggestion);
        return all;
    }

    get actionTabs() {
        const all = this.allActions;
        const warnings = all.filter((a) => !a.isSuggestion).length;
        return [
            { key: 'all', label: 'All', count: all.length },
            { key: 'warnings', label: 'Warnings', count: warnings },
            { key: 'suggestions', label: 'Suggestions', count: all.length - warnings }
        ].map((t) => ({
            ...t,
            selected: t.key === this.actionTab ? 'true' : 'false',
            className: `na-tab${t.key === this.actionTab ? ' na-tab_on' : ''}`
        }));
    }

    handleActionTab(event) {
        this.actionTab = event.currentTarget.dataset.tab;
        this.showAllActions = false;
    }

    get actionItems() {
        const list = this.showAllActions ? this.tabActions : this.tabActions.slice(0, ACTIONS_SHOWN);
        return list.map((a) => {
            const reasons = (a.reasons || []).map((r, i) => ({
                key: `${a.key}-r${i}`,
                text: r.amount === null || r.amount === undefined ? r.label : `${r.label} ${this.money(r.amount, true)}`,
                className: `why${r.positive ? ' why_up' : ''}`
            }));
            return {
                ...a,
                icon: a.isSuggestion ? 'utility:sparkles' : SEVERITY_ICON[a.severity] || 'utility:info',
                iconLabel: a.isSuggestion ? 'Suggestion' : a.severity === 'high' ? 'Urgent' : a.severity === 'medium' ? 'Needs attention' : 'Tidy-up',
                kindLabel: a.isSuggestion ? 'Suggestion' : 'Warning',
                kindClass: `kind kind_${a.isSuggestion ? 'suggestion' : 'warning'}`,
                className: `action action_${a.isSuggestion ? 'suggestion' : a.severity}`,
                reasonChips: reasons,
                hasReasons: reasons.length > 0,
                primaryVariant: a.actionType === 'setTier' ? 'brand' : 'neutral',
                busy: this.busyKey === a.key
            };
        });
    }

    get actionCount() {
        return this.allActions.length;
    }

    get hasActions() {
        return this.tabActions.length > 0;
    }

    get emptyActionsText() {
        if (this.actionTab === 'warnings') return 'No warnings for these filters.';
        if (this.actionTab === 'suggestions') return 'No suggestions for these filters.';
        return 'Nothing needs attention for these filters.';
    }

    get showMoreActions() {
        return !this.showAllActions && this.tabActions.length > ACTIONS_SHOWN;
    }

    get moreActionsLabel() {
        return `Show ${this.tabActions.length - ACTIONS_SHOWN} more`;
    }

    handleShowMoreActions() {
        this.showAllActions = true;
    }

    handleDismiss(event) {
        const key = event.currentTarget.dataset.key;
        this.dismissed = { ...this.dismissed, [key]: true };
    }

    async handleActionClick(event) {
        const key = event.currentTarget.dataset.key;
        const item = this.allActions.find((a) => a.key === key);
        if (!item) return;
        if (item.actionType === 'filter') {
            const changes = { [item.filterField]: item.filterValue };
            if (item.filterField2) changes[item.filterField2] = item.filterValue2;
            this.setFilter(changes);
            return;
        }
        if (item.actionType === 'setTier') {
            this.busyKey = key;
            try {
                await updateRecord({ fields: { Id: item.recordId, Tier__c: item.setValue } });
                this.dispatchEvent(new ShowToastEvent({ title: `${item.actionLabel.replace(/^Set /, '')} set`, message: item.title.replace(/^Set a Tier: /, ''), variant: 'success' }));
                await this.load();
            } catch (e) {
                this.dispatchEvent(new ShowToastEvent({ title: 'Could not set the Tier', message: errorText(e), variant: 'error', mode: 'sticky' }));
            } finally {
                this.busyKey = null;
            }
            return;
        }
        if (item.actionType === 'assign') {
            this.busyKey = key;
            try {
                await updateRecord({ fields: { Id: item.recordId, OwnerId: USER_ID } });
                this.dispatchEvent(new ShowToastEvent({ title: 'Assigned to you', message: item.title, variant: 'success' }));
                await this.load();
            } catch (e) {
                this.dispatchEvent(new ShowToastEvent({ title: 'Could not assign', message: errorText(e), variant: 'error', mode: 'sticky' }));
            } finally {
                this.busyKey = null;
            }
            return;
        }
        this.openRecord(item.recordId);
    }

    handleActionOpen(event) {
        const item = this.allActions.find((a) => a.key === event.currentTarget.dataset.key);
        if (item && item.recordId) this.openRecord(item.recordId);
    }

    // ------------------------------------------------------------ signals

    get signalItems() {
        return ((this.data && this.data.signals) || []).map((s) => ({
            ...s,
            dateLabel: s.signalDate ? this.dateFormat.format(new Date(`${s.signalDate}T00:00:00`)) : '',
            iarrText: this.money(s.iarr, this.available.iarr),
            billedText: this.money(s.billedIarr, this.available.billedIarr),
            isClosedWon: s.kind === 'closedWon',
            badgeClass: `signal-source signal-source_${s.kind}`
        }));
    }

    get hasSignals() {
        return this.signalItems.length > 0;
    }

    get sourceSetupNote() {
        return !this.available.source;
    }

    handleSignalTitle(event) {
        event.preventDefault();
        this.openRecord(event.currentTarget.dataset.id);
    }

    handleCreateFromSignal(event) {
        const { account, opportunity } = event.currentTarget.dataset;
        const defaults = { Account__c: account };
        if (opportunity && this.available.opportunity) defaults.Opportunity__c = opportunity;
        this[NavigationMixin.Navigate]({
            type: 'standard__objectPage',
            attributes: { objectApiName: ACT_OBJECT, actionName: 'new' },
            state: { defaultFieldValues: encodeDefaultFieldValues(defaults) }
        });
    }

    handleOpenSignal(event) {
        this.openRecord(event.currentTarget.dataset.id);
    }

    // ------------------------------------------------------------ navigation

    openRecord(recordId) {
        if (!recordId) return;
        this[NavigationMixin.Navigate]({ type: 'standard__recordPage', attributes: { recordId, actionName: 'view' } });
    }

    handleNewAct() {
        this[NavigationMixin.Navigate]({ type: 'standard__objectPage', attributes: { objectApiName: ACT_OBJECT, actionName: 'new' } });
    }
}
