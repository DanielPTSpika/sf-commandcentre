import { LightningElement, api, wire } from 'lwc';
import { getRecord } from 'lightning/uiRecordApi';
import { getObjectInfo } from 'lightning/uiObjectInfoApi';
import { NavigationMixin } from 'lightning/navigation';
import LOCALE from '@salesforce/i18n/locale';

const ACT_OBJECT = 'Act_of_Advocacy__c';
const DAY_MS = 24 * 60 * 60 * 1000;
const NARROW_PX = 560;

// Friendly names for the known date fields. Anything else uses the field label.
const DEFAULT_LABELS = {
    Date__c: 'Act date',
    Date_Published__c: 'Published',
    Date_Sent_To_Customer__c: 'Sent to customer',
    Date_Archived__c: 'Archived',
    Date_Consent_Granted__c: 'Consent granted',
    Date_to_be_Actioned__c: 'To be actioned',
    CreatedDate: 'Created'
};

const DEFAULT_FIELDS = 'Date__c, Date_Sent_To_Customer__c, Date_Consent_Granted__c, Date_Published__c, Date_to_be_Actioned__c, Date_Archived__c';

/** "Field__c" or "Field__c: Label" items, comma or newline separated. */
export function parseFieldList(text) {
    return String(text || '')
        .split(/[,\n;]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
            const i = s.indexOf(':');
            const field = (i > -1 ? s.slice(0, i) : s).trim();
            const label = i > -1 ? s.slice(i + 1).trim() : '';
            return { field, label };
        })
        .filter((x) => /^[A-Za-z][A-Za-z0-9_]*$/.test(x.field));
}

/** Local midnight for a Date ('2026-12-09') or Date/Time (ISO) value. */
export function toDay(value) {
    if (!value) return null;
    const s = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const [y, m, d] = s.split('-').map(Number);
        return new Date(y, m - 1, d);
    }
    const dt = new Date(s);
    if (Number.isNaN(dt.getTime())) return null;
    return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function daysBetween(a, b) {
    return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}

function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function spanText(days) {
    if (days === 0) return 'same day';
    if (Math.abs(days) < 60) return plural(Math.abs(days), 'day');
    const months = Math.round(Math.abs(days) / 30.4);
    return plural(months, 'month');
}

export default class AdvocacyActMilestones extends NavigationMixin(LightningElement) {
    @api recordId;
    @api cardTitle = 'Act milestones';
    @api dateFields = DEFAULT_FIELDS;
    @api showCreated = false;
    @api dueFields = 'Date_to_be_Actioned__c';
    @api doneFields = 'Date_Published__c, Date_Archived__c';

    objectInfo;
    record;
    error;
    isNarrow = false;
    _observer;

    // ------------------------------------------------------------ data

    get configured() {
        const list = parseFieldList(this.dateFields || DEFAULT_FIELDS);
        if (this.showCreated && !list.some((x) => x.field === 'CreatedDate')) list.unshift({ field: 'CreatedDate', label: '' });
        return list;
    }

    get optionalFieldList() {
        const extra = [...parseFieldList(this.dueFields), ...parseFieldList(this.doneFields)].map((x) => x.field);
        const names = new Set([...this.configured.map((x) => x.field), ...extra, 'CreatedDate', 'Name']);
        return [...names].map((f) => `${ACT_OBJECT}.${f}`);
    }

    @wire(getObjectInfo, { objectApiName: ACT_OBJECT })
    wiredInfo({ data, error }) {
        if (data) this.objectInfo = data;
        if (error) this.error = error;
    }

    @wire(getRecord, { recordId: '$recordId', optionalFields: '$optionalFieldList' })
    wiredRecord({ data, error }) {
        if (data) {
            this.record = data;
            this.error = undefined;
        }
        if (error) this.error = error;
    }

    get isLoading() {
        return !this.error && (!this.record || !this.objectInfo);
    }

    get errorText() {
        const e = this.error;
        if (!e) return '';
        const body = e.body;
        if (Array.isArray(body)) return body.map((x) => x.message).join(' ');
        return (body && body.message) || e.message || 'The dates could not be loaded.';
    }

    fieldInfo(name) {
        const fields = (this.objectInfo && this.objectInfo.fields) || {};
        if (fields[name]) return fields[name];
        // API names are case-insensitive
        const key = Object.keys(fields).find((k) => k.toLowerCase() === name.toLowerCase());
        return key ? fields[key] : null;
    }

    valueOf(name) {
        const info = this.fieldInfo(name);
        const fields = (this.record && this.record.fields) || {};
        const f = info ? fields[info.apiName] : fields[name];
        return f ? f.value : null;
    }

    get today() {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    get dateFormat() {
        return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    }

    get timeFormat() {
        return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    // ------------------------------------------------------------ milestones

    /** Every configured field that exists and is a date: { field, label, day, raw, isDateTime } */
    get model() {
        const found = [];
        const missing = [];
        const notDate = [];
        this.configured.forEach(({ field, label }) => {
            const info = this.fieldInfo(field);
            if (!info) {
                missing.push(field);
                return;
            }
            if (info.dataType !== 'Date' && info.dataType !== 'DateTime') {
                notDate.push(field);
                return;
            }
            const raw = this.valueOf(field);
            found.push({
                field: info.apiName,
                label: label || DEFAULT_LABELS[info.apiName] || info.label,
                raw,
                day: toDay(raw),
                isDateTime: info.dataType === 'DateTime'
            });
        });
        return { found, missing, notDate };
    }

    get isDone() {
        return parseFieldList(this.doneFields).some((x) => !!this.valueOf(x.field));
    }

    get dueSet() {
        return new Set(parseFieldList(this.dueFields).map((x) => x.field.toLowerCase()));
    }

    get milestones() {
        const today = this.today;
        const done = this.isDone;
        const due = this.dueSet;
        const dated = this.model.found.filter((m) => m.day).sort((a, b) => a.day - b.day || a.label.localeCompare(b.label));
        const items = [];
        let todayPlaced = false;
        let prev = null;
        dated.forEach((m) => {
            if (!todayPlaced && m.day > today) {
                items.push(this.todayItem(prev, today));
                todayPlaced = true;
                prev = { day: today };
            }
            const diff = daysBetween(today, m.day);
            const isDue = due.has(m.field.toLowerCase());
            let state;
            let note;
            if (diff > 0) {
                state = 'upcoming';
                note = `in ${spanText(diff)}`;
            } else if (isDue && !done && diff < 0) {
                state = 'overdue';
                note = `overdue by ${spanText(-diff)}`;
            } else if (diff === 0) {
                state = isDue && !done ? 'due' : 'done';
                note = 'today';
            } else {
                state = 'done';
                note = `${spanText(-diff)} ago`;
            }
            const gap = prev ? daysBetween(prev.day, m.day) : null;
            items.push({
                key: m.field,
                isToday: false,
                label: m.label,
                field: m.field,
                dateText: this.dateFormat.format(m.day),
                title: `${m.label} (${m.field}): ${m.isDateTime && m.raw ? this.timeFormat.format(new Date(m.raw)) : this.dateFormat.format(m.day)}`,
                note,
                state,
                gapText: gap === null ? '' : `+${spanText(gap)}`,
                hasGap: gap !== null,
                className: `ms ms_${state}`,
                showIcon: true,
                icon: state === 'done' ? 'utility:check' : state === 'overdue' ? 'utility:warning' : state === 'upcoming' ? 'utility:clock' : 'utility:event'
            });
            prev = m;
        });
        if (!todayPlaced && dated.length) items.push(this.todayItem(prev, today));
        return items;
    }

    todayItem(prev, today) {
        const gap = prev ? daysBetween(prev.day, today) : null;
        return {
            key: 'today',
            isToday: true,
            label: 'Today',
            dateText: this.dateFormat.format(today),
            title: `Today, ${this.dateFormat.format(today)}`,
            gapText: gap ? `+${spanText(gap)}` : '',
            hasGap: !!gap,
            className: 'ms ms_today'
        };
    }

    get hasMilestones() {
        return this.model.found.some((m) => m.day);
    }

    get notSet() {
        return this.model.found.filter((m) => !m.day).map((m) => ({ key: `ns-${m.field}`, label: m.label, title: `${m.field} is empty` }));
    }

    get hasNotSet() {
        return this.notSet.length > 0;
    }

    get setupNote() {
        const { missing, notDate } = this.model;
        const parts = [];
        if (missing.length) parts.push(`Not found or not visible to you: ${missing.join(', ')}.`);
        if (notDate.length) parts.push(`Not a Date or Date/Time field: ${notDate.join(', ')}.`);
        return parts.join(' ');
    }

    /** Durations worth knowing at a glance */
    get summary() {
        const get = (name) => {
            const m = this.model.found.find((x) => x.field.toLowerCase() === name.toLowerCase());
            return m && m.day ? m : null;
        };
        const created = toDay(this.valueOf('CreatedDate'));
        const out = [];
        const pub = get('Date_Published__c');
        if (created && pub) out.push({ key: 'sum-pub', label: 'Created to published', value: spanText(daysBetween(created, pub.day)) });
        else if (created && !this.isDone) out.push({ key: 'sum-open', label: 'Open for', value: spanText(daysBetween(created, this.today)) });
        const sent = get('Date_Sent_To_Customer__c');
        const consent = get('Date_Consent_Granted__c');
        if (sent && consent && consent.day >= sent.day) out.push({ key: 'sum-consent', label: 'Sent to consent', value: spanText(daysBetween(sent.day, consent.day)) });
        if (sent && pub && pub.day >= sent.day) out.push({ key: 'sum-sent-pub', label: 'Sent to published', value: spanText(daysBetween(sent.day, pub.day)) });
        return out;
    }

    get hasSummary() {
        return this.summary.length > 0;
    }

    /** Dates in an order that usually means something was missed */
    get warnings() {
        const get = (name) => {
            const m = this.model.found.find((x) => x.field.toLowerCase() === name.toLowerCase());
            return m && m.day ? m : null;
        };
        const out = [];
        const pub = get('Date_Published__c');
        const consent = get('Date_Consent_Granted__c');
        const sent = get('Date_Sent_To_Customer__c');
        const archived = get('Date_Archived__c');
        const consentInfo = this.fieldInfo('Date_Consent_Granted__c');
        if (pub && consentInfo && !consent && pub.day <= this.today) out.push('Published, but no consent date is recorded.');
        if (pub && consent && pub.day < consent.day) out.push(`Published ${spanText(daysBetween(pub.day, consent.day))} before consent was granted.`);
        if (pub && sent && pub.day < sent.day) out.push('Published before it was sent to the customer.');
        if (archived && pub && archived.day < pub.day) out.push('Archived before it was published.');
        return out.map((text, i) => ({ key: `w-${i}`, text }));
    }

    get hasWarnings() {
        return this.warnings.length > 0;
    }

    get trackClass() {
        return `track${this.isNarrow ? ' track_vertical' : ''}`;
    }

    // ------------------------------------------------------------ layout and actions

    renderedCallback() {
        if (this._observer || typeof ResizeObserver === 'undefined') return;
        const card = this.template.querySelector('.wrap');
        if (!card) return;
        this._observer = new ResizeObserver((entries) => {
            const width = entries[0].contentRect.width;
            const narrow = width > 0 && width < NARROW_PX;
            if (narrow !== this.isNarrow) this.isNarrow = narrow;
        });
        this._observer.observe(card);
    }

    disconnectedCallback() {
        if (this._observer) this._observer.disconnect();
        this._observer = null;
    }

    handleEdit() {
        this[NavigationMixin.Navigate]({
            type: 'standard__recordPage',
            attributes: { recordId: this.recordId, objectApiName: ACT_OBJECT, actionName: 'edit' }
        });
    }
}
