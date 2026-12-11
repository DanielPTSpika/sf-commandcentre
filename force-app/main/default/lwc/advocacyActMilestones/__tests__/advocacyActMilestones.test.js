import { createElement } from 'lwc';
import AdvocacyActMilestones, { parseFieldList, toDay, daysBetween } from 'c/advocacyActMilestones';
import { getRecord } from 'lightning/uiRecordApi';
import { getObjectInfo } from 'lightning/uiObjectInfoApi';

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

const field = (apiName, label, dataType = 'Date') => ({ apiName, label, dataType });
const INFO = {
    apiName: 'Act_of_Advocacy__c',
    fields: {
        Name: field('Name', 'Name', 'String'),
        CreatedDate: field('CreatedDate', 'Created Date', 'DateTime'),
        Date__c: field('Date__c', 'Date'),
        Date_Published__c: field('Date_Published__c', 'Date Published'),
        Date_Sent_To_Customer__c: field('Date_Sent_To_Customer__c', 'Date Sent To Customer'),
        Date_Archived__c: field('Date_Archived__c', 'Date Archived'),
        Date_Consent_Granted__c: field('Date_Consent_Granted__c', 'Date Consent Granted', 'DateTime'),
        Date_to_be_Actioned__c: field('Date_to_be_Actioned__c', 'Date to be Actioned')
    }
};

// Dates relative to "today" so the tests don't age
const shift = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function record(values) {
    const fields = {};
    Object.entries(values).forEach(([k, v]) => {
        fields[k] = { value: v, displayValue: null };
    });
    return { apiName: 'Act_of_Advocacy__c', id: 'a01000000000001AAA', fields };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const q = (el, s) => el.shadowRoot.querySelector(s);
const qa = (el, s) => [...el.shadowRoot.querySelectorAll(s)];
const stats = (el) => qa(el, '.stat').map((s) => `${s.querySelector('.stat-label').textContent} ${s.querySelector('.stat-value').textContent}`);

async function render(values, props = {}, info = INFO) {
    const el = createElement('c-advocacy-act-milestones', { is: AdvocacyActMilestones });
    el.recordId = 'a01000000000001AAA';
    Object.assign(el, props);
    document.body.appendChild(el);
    getObjectInfo.emit(info);
    getRecord.emit(record(values));
    await flush();
    return el;
}

describe('c-advocacy-act-milestones helpers', () => {
    it('parses field lists with optional labels', () => {
        expect(parseFieldList('Date__c: Kick-off, Date_Published__c\nbad field!, ')).toEqual([
            { field: 'Date__c', label: 'Kick-off' },
            { field: 'Date_Published__c', label: '' }
        ]);
    });

    it('reads Date and Date/Time values as local days', () => {
        expect(toDay('2026-12-09').getDate()).toBe(9);
        expect(toDay(null)).toBeNull();
        expect(daysBetween(toDay('2026-11-30'), toDay('2026-12-09'))).toBe(9);
    });
});

describe('c-advocacy-act-milestones', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('shows dated milestones in date order, with Today between past and future and gaps between stops', async () => {
        const el = await render({
            CreatedDate: `${shift(-60)}T09:00:00.000Z`,
            Date__c: shift(-40),
            Date_Sent_To_Customer__c: shift(-30),
            Date_Consent_Granted__c: `${shift(-20)}T15:30:00.000Z`,
            Date_Published__c: shift(-5),
            Date_to_be_Actioned__c: shift(10),
            Date_Archived__c: null
        });
        const labels = qa(el, 'li.ms .label').map((x) => x.textContent);
        expect(labels).toEqual(['Act date', 'Sent to customer', 'Consent granted', 'Published', 'Today', 'To be actioned']);
        const items = qa(el, 'li.ms');
        expect(items[0].className).toContain('ms_done');
        expect(items[4].className).toContain('ms_today');
        expect(items[5].className).toContain('ms_upcoming');
        expect(items[5].querySelector('.note').textContent).toBe('in 10 days');
        expect(items[1].querySelector('.gap').textContent).toBe('+10 days');
        expect(items[0].querySelector('.gap')).toBeNull();

        // Archived has no date yet
        expect(qa(el, '.chip').map((c) => c.textContent)).toEqual(['Archived']);
        // Summary: created to published, sent to consent, sent to published
        expect(stats(el)).toContain('Created to published 55 days');
        expect(stats(el)).toContain('Sent to consent 10 days');
        expect(q(el, '.warnings')).toBeNull();
    });

    it('marks a passed action date as overdue while the act is not published or archived', async () => {
        const el = await render({ CreatedDate: `${shift(-30)}T09:00:00.000Z`, Date__c: shift(-20), Date_to_be_Actioned__c: shift(-3) });
        const due = qa(el, 'li.ms').find((li) => li.querySelector('.label').textContent === 'To be actioned');
        expect(due.className).toContain('ms_overdue');
        expect(due.querySelector('.note').textContent).toBe('overdue by 3 days');
        // Today comes last when nothing is in the future
        const labels = qa(el, 'li.ms .label').map((x) => x.textContent);
        expect(labels[labels.length - 1]).toBe('Today');
        expect(stats(el)).toContain('Open for 30 days');
    });

    it('does not call a past action date overdue once the act is published', async () => {
        const el = await render({ Date_to_be_Actioned__c: shift(-3), Date_Published__c: shift(-1), Date_Consent_Granted__c: `${shift(-10)}T09:00:00.000Z` });
        const due = qa(el, 'li.ms').find((li) => li.querySelector('.label').textContent === 'To be actioned');
        expect(due.className).toContain('ms_done');
    });

    it('flags dates in a suspicious order', async () => {
        const el = await render({ Date_Published__c: shift(-10), Date_Consent_Granted__c: `${shift(-2)}T09:00:00.000Z`, Date_Sent_To_Customer__c: shift(-4) });
        const warnings = qa(el, '.warnings li').map((w) => w.textContent.trim());
        expect(warnings).toContain('Published 8 days before consent was granted.');
        expect(warnings).toContain('Published before it was sent to the customer.');
    });

    it('warns when published without a consent date', async () => {
        const el = await render({ Date_Published__c: shift(-10) });
        expect(q(el, '.warnings').textContent).toContain('no consent date is recorded');
    });

    it('lists fields that are missing or not dates, and uses custom labels', async () => {
        const info = { ...INFO, fields: { ...INFO.fields, Name: field('Name', 'Name', 'String') } };
        delete info.fields.Date_Archived__c;
        const el = await render({ Date__c: shift(-2) }, { dateFields: 'Date__c: Kick-off, Date_Archived__c, Name' }, info);
        expect(qa(el, 'li.ms .label').map((x) => x.textContent)).toEqual(['Kick-off', 'Today']);
        expect(q(el, '.setup').textContent).toBe('Not found or not visible to you: Date_Archived__c. Not a Date or Date/Time field: Name.');
    });

    it('shows an empty state with no dates, and opens the edit page', async () => {
        const el = await render({});
        expect(q(el, '.empty').textContent).toBe('No dates recorded on this act yet.');
        expect(qa(el, '.chip').length).toBe(6);
        q(el, 'lightning-button-icon').click();
        expect(mockNavigate).toHaveBeenCalledWith(expect.objectContaining({ attributes: expect.objectContaining({ actionName: 'edit' }) }));
    });

    it('can start with the Created date', async () => {
        const el = await render({ CreatedDate: `${shift(-15)}T09:00:00.000Z`, Date__c: shift(-5) }, { showCreated: true });
        expect(qa(el, 'li.ms .label').map((x) => x.textContent)).toEqual(['Created', 'Act date', 'Today']);
    });
});
