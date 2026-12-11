import { LightningElement, api } from 'lwc';
import { NavigationMixin } from 'lightning/navigation';
import { encodeDefaultFieldValues } from 'lightning/pageReferenceUtils';
import LOCALE from '@salesforce/i18n/locale';
import getTimeline from '@salesforce/apex/AdvocacyTimelineController.getTimeline';
import { consentView, statusColour, statusStage, suggestNextSteps } from 'c/advocacyNextSteps';

const ACT_OBJECT = 'Act_of_Advocacy__c';

// First matching keyword wins, so more specific words come first.
const TYPE_ICONS = [
    { words: ['analyst'], icon: 'standard:report' },
    { words: ['video'], icon: 'standard:video' },
    { words: ['speak', 'event', 'webinar', 'panel', 'fusion'], icon: 'standard:event' },
    { words: ['case study', 'story', 'article', 'blog'], icon: 'standard:article' },
    { words: ['quote', 'testimonial', 'press'], icon: 'standard:quotes' },
    { words: ['reference', 'call'], icon: 'standard:call' },
    { words: ['review', 'survey'], icon: 'standard:survey' }
];
const DEFAULT_ICON = 'standard:feedback';

// Badge colour follows the Status__c value: green published, orange waiting, red cancelled, grey otherwise.
const BADGE_BY_COLOUR = {
    green: 'slds-badge slds-theme_success',
    orange: 'slds-badge slds-theme_warning',
    red: 'slds-badge slds-theme_error',
    default: 'slds-badge'
};

function pick(list, text, field, fallback) {
    const value = (text || '').toLowerCase();
    const hit = list.find((entry) => entry.words.some((w) => value.includes(w)));
    return hit ? hit[field] : fallback;
}

// Apex Dates arrive as 'YYYY-MM-DD'; build a local date so time zones don't shift the day.
function parseDate(value) {
    if (!value) return null;
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
}

function startOfToday() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function textOrNull(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function intOrNull(value) {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : null;
}

// Accepts full links and bare domains (www.example.com); rejects other schemes such as javascript:.
function safeUrl(url) {
    if (!url) return null;
    const value = url.trim();
    if (/^https?:\/\//i.test(value)) return value;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
    return /^[\w-]+(\.[\w-]+)+/.test(value) ? `https://${value}` : null;
}

export default class AdvocacyTimeline extends NavigationMixin(LightningElement) {
    @api cardTitle = 'Acts of Advocacy';
    @api typeField = 'Type__c';
    @api statusField = 'Status__c';
    @api dateField = 'Date__c';
    @api urlField = 'Content_URL__c';
    @api actConsentField = 'Consent__c';
    @api descriptionField = 'Description__c';
    @api consentField;
    @api fatigueMonths = 6;
    @api fatigueThreshold = 3;
    @api maxItems = 5;

    data;
    error;
    loading = false;
    slow = false;
    expanded = {};
    _recordId;
    _connected = false;

    @api
    get recordId() {
        return this._recordId;
    }
    set recordId(value) {
        const changed = value !== this._recordId;
        this._recordId = value;
        if (changed && this._connected) this.load();
    }

    connectedCallback() {
        this._connected = true;
        this.load();
    }

    // Called directly rather than through @wire: a wire never fires while any of its
    // inputs is undefined, which is the case when an optional setting is left blank.
    async load() {
        if (!this._recordId) {
            this.data = { items: [], totalCount: 0, fatigue: [], warnings: [] };
            return;
        }
        this.loading = true;
        this.slow = false;
        const started = Date.now();
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        const slowTimer = setTimeout(() => {
            if (this.loading) this.slow = true;
        }, 10000);
        try {
            this.data = await getTimeline({
                recordId: this._recordId,
                typeField: textOrNull(this.typeField),
                statusField: textOrNull(this.statusField),
                dateField: textOrNull(this.dateField),
                urlField: textOrNull(this.urlField),
                actConsentField: textOrNull(this.actConsentField),
                descriptionField: textOrNull(this.descriptionField),
                consentField: textOrNull(this.consentField),
                fatigueMonths: intOrNull(this.fatigueMonths),
                fatigueThreshold: intOrNull(this.fatigueThreshold),
                maxItems: intOrNull(this.maxItems)
            });
            this.error = undefined;
        } catch (e) {
            this.error = e;
            this.data = undefined;
        } finally {
            clearTimeout(slowTimer);
            this.loading = false;
            this.slow = false;
            // eslint-disable-next-line no-console
            console.debug(`advocacyTimeline: loaded in ${Date.now() - started} ms`);
        }
    }

    get isLoading() {
        return this.loading || (!this.data && !this.error);
    }

    get errorMessage() {
        if (!this.error) return null;
        const body = this.error.body;
        if (Array.isArray(body)) return body.map((e) => e.message).join(', ');
        return (body && body.message) || this.error.message || 'Could not load acts of advocacy.';
    }

    get hasItems() {
        return !!(this.data && this.data.items && this.data.items.length);
    }

    get isEmpty() {
        return !!(this.data && this.data.items && this.data.items.length === 0);
    }

    get warnings() {
        return this.data && this.data.warnings && this.data.warnings.length ? this.data.warnings.join(' ') : null;
    }

    get fatigueMessages() {
        if (!this.data || !this.data.fatigue) return [];
        return this.data.fatigue.map((f) => ({
            key: f.contactId,
            text: this.isContactPage
                ? `This contact has been asked ${f.askCount} times in the last ${this.fatigueMonths} months. Consider someone else at the account for the next ask.`
                : `${f.contactName || 'A contact'} has been asked ${f.askCount} times in the last ${this.fatigueMonths} months.`
        }));
    }

    get isContactPage() {
        return !!(this.data && this.data.parentObject === 'Contact');
    }

    get hasFatigue() {
        return this.fatigueMessages.length > 0;
    }

    get consentLabel() {
        if (!this.data || !this.data.consent) return '';
        return `Consent on record: ${this.data.consent.split(';').join(', ')}`;
    }

    get hasDescriptionField() {
        return !!textOrNull(this.descriptionField);
    }

    get descriptionIsRichText() {
        return !!(this.data && this.data.descriptionIsRichText);
    }

    toggleAct(event) {
        const id = event.currentTarget.dataset.id;
        this.expanded = { ...this.expanded, [id]: !this.expanded[id] };
    }

    get totalCount() {
        return this.data ? this.data.totalCount : 0;
    }

    get showViewAll() {
        return !!(this.data && this.data.relationshipName && this.data.totalCount > 0);
    }

    get columns() {
        if (!this.hasItems) return [];
        const formatter = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
        const today = startOfToday();
        const months = Number(this.fatigueMonths) || 0;
        const windowStart = new Date(today);
        windowStart.setMonth(windowStart.getMonth() - months);
        const inWindow = (d) => months > 0 && d && d >= windowStart && d <= today;

        const fatiguedIds = new Set((this.data.fatigue || []).map((f) => f.contactId));
        const consentConfigured = !!textOrNull(this.actConsentField);
        const cols = [];
        let todayPlaced = false;
        let bandLabelPlaced = false;
        const todayColumn = () => ({
            key: 'today',
            isToday: true,
            colClass: 'col col_today',
            trackClass: months > 0 ? 'track track_window' : 'track'
        });

        this.data.items.forEach((item) => {
            const d = parseDate(item.actDate);
            const future = d && d > today;
            if (future && !todayPlaced) {
                cols.push(todayColumn());
                todayPlaced = true;
            }
            const windowed = inWindow(d);
            const showBand = windowed && !bandLabelPlaced;
            if (showBand) bandLabelPlaced = true;
            const url = safeUrl(item.contentUrl);
            const consent = consentView(item.consent);
            const isOpen = !!this.expanded[item.id];
            const steps = suggestNextSteps({
                item,
                stage: statusStage(item.status),
                consentState: consent ? consent.state : null,
                consentConfigured,
                fatigued: !!(item.contactId && fatiguedIds.has(item.contactId)),
                ageDays: d && !future ? Math.floor((today - d) / 86400000) : null,
                url,
                description: item.description
            }, 3);

            cols.push({
                key: item.id,
                isToday: false,
                recordId: item.id,
                colClass: 'col',
                trackClass: windowed ? 'track track_window' : 'track',
                bandLabel: showBand ? `Last ${months} months` : '',
                iconName: pick(TYPE_ICONS, item.actType, 'icon', DEFAULT_ICON),
                iconWrapClass: future ? 'icon-wrap icon-wrap_future' : 'icon-wrap',
                typeLabel: item.actType || 'Act of advocacy',
                title: item.actType || item.name,
                dateLabel: d ? formatter.format(d) : 'No date',
                // Tier__c: first picklist value = highest priority, shown strongest
                tierLabel: item.tier || (this.data.hasTier ? 'No tier' : null),
                tierClass: item.tier
                    ? `tier-badge tier-badge_${item.tierRank === 0 ? 1 : item.tierRank === 1 ? 2 : 3}`
                    : 'tier-badge tier-badge_none',
                // On a Contact page the person is the page itself, so show the account instead.
                contactLabel: this.isContactPage ? item.accountName || '' : item.contactName || '',
                personLinkId: this.isContactPage ? item.accountId : item.contactId,
                contactId: item.contactId,
                description: item.description || '',
                hasDescription: !!(item.description && item.description.trim()),
                panelId: `panel-${item.id}`,
                isOpen,
                ariaExpanded: isOpen ? 'true' : 'false',
                toggleIcon: isOpen ? 'utility:chevrondown' : 'utility:chevronright',
                toggleLabel: isOpen ? 'Hide details' : 'Show details',
                nextSteps: steps.map((step, i) => ({ key: `${item.id}-${i}`, text: step.text })),
                hasNextSteps: steps.length > 0,
                hasContactLink: this.isContactPage
                    ? !!(item.accountId && item.accountName)
                    : !!(item.contactId && item.contactName),
                consentLabel: consent ? consent.label : null,
                consentIcon: consent ? consent.icon : null,
                consentClass: consent ? consent.cls : null,
                opportunityLabel: item.opportunityName ? `For ${item.opportunityName}` : '',
                status: item.status,
                badgeClass: BADGE_BY_COLOUR[statusColour(item.status)] + ' act-badge',
                contentUrl: url,
                linkLabel: 'View content',
                linkAssistive: `${item.actType || item.name}: opens in a new tab`
            });
        });

        if (!todayPlaced) cols.push(todayColumn());
        return cols;
    }

    openRecord(event) {
        event.preventDefault();
        this[NavigationMixin.Navigate]({
            type: 'standard__recordPage',
            attributes: { recordId: event.currentTarget.dataset.id, actionName: 'view' }
        });
    }

    handleNew() {
        this[NavigationMixin.Navigate]({
            type: 'standard__objectPage',
            attributes: { objectApiName: ACT_OBJECT, actionName: 'new' },
            state: {
                defaultFieldValues: encodeDefaultFieldValues(this.newDefaults()),
                navigationLocation: 'RELATED_LIST'
            }
        });
    }

    handleRefresh() {
        return this.load();
    }

    newDefaults() {
        const accountId = this.data && this.data.parentAccountId;
        if (this.isContactPage) {
            return accountId ? { Contact__c: this.recordId, Account__c: accountId } : { Contact__c: this.recordId };
        }
        return { Account__c: this.recordId };
    }

    viewAll(event) {
        event.preventDefault();
        this[NavigationMixin.Navigate]({
            type: 'standard__recordRelationshipPage',
            attributes: {
                recordId: this.recordId,
                objectApiName: this.data.parentObject || 'Account',
                relationshipApiName: this.data.relationshipName,
                actionName: 'view'
            }
        });
    }
}
