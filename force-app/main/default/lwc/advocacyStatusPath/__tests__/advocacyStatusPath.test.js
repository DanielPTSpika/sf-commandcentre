import { createElement } from 'lwc';
import AdvocacyStatusPath from 'c/advocacyStatusPath';
import { getRecord, updateRecord } from 'lightning/uiRecordApi';
import { getObjectInfo, getPicklistValuesByRecordType } from 'lightning/uiObjectInfoApi';
import getFatigue from '@salesforce/apex/AdvocacyContactFatigueController.getFatigue';

jest.mock('@salesforce/apex/AdvocacyContactFatigueController.getFatigue', () => ({ default: jest.fn() }), { virtual: true });

const FATIGUE = {
    contactId: '003000000000001AAA',
    contactName: 'Priya Shah',
    accountId: '001000000000001AAA',
    accountName: 'Kestrel Financial',
    count: 3,
    threshold: 3,
    months: 6,
    level: 'over',
    canReassign: true,
    history: [
        { recordId: 'a01000000000009AAA', name: 'AOA-9', actType: 'Case study', status: 'Published/Active', actDate: '2026-10-14', isThis: false, counted: true },
        { recordId: 'a01000000000001AAA', name: 'AOA-1', actType: 'Customer video', status: 'In Progress', actDate: '2026-12-01', isThis: true, counted: true }
    ],
    suggestions: [
        { contactId: '003000000000002AAA', name: 'Marcus Feld', title: 'CIO', recentCount: 0, totalCount: 0, seniority: 3, best: true, fatigued: false, reasons: [{ label: 'Not asked before', positive: true }, { label: 'C-level', positive: true }] },
        { contactId: '003000000000003AAA', name: 'Aisha Rahman', title: 'Head of Intelligent Automation', recentCount: 0, totalCount: 1, lastAsked: '2026-02-10', seniority: 2, best: false, fatigued: false, reasons: [{ label: 'Not asked in 6 months', positive: true }] }
    ],
    others: [
        { contactId: '003000000000002AAA', name: 'Marcus Feld', title: 'CIO', recentCount: 0, fatigued: false },
        { contactId: '003000000000003AAA', name: 'Aisha Rahman', title: 'Head of Intelligent Automation', recentCount: 0, fatigued: false },
        { contactId: '003000000000004AAA', name: 'Busy Person', title: 'CFO', recentCount: 4, fatigued: true }
    ]
};
const FATIGUE_INFO = {
    defaultRecordTypeId: '012000000000000AAA',
    fields: {
        Status__c: { label: 'Status', updateable: true },
        Status_Reason__c: { label: 'Status Reason', updateable: true },
        Contact__c: { apiName: 'Contact__c', label: 'Contact', updateable: true, dataType: 'Reference' },
        Consent__c: { apiName: 'Consent__c', label: 'Consent', updateable: true, dataType: 'Picklist' },
        Description__c: { apiName: 'Description__c', label: 'Description', updateable: true, dataType: 'TextArea', htmlFormatted: false }
    }
};
const WITH_CONTACT = { Contact__c: '003000000000001AAA', Contact__r: { fields: { Name: { value: 'Priya Shah' } } }, Consent__c: 'Granted', Description__c: 'Video shoot pencilled.' };

async function renderFatigue(status, fatigue, props = {}) {
    getFatigue.mockResolvedValue(fatigue);
    const el = createElement('c-advocacy-status-path', { is: AdvocacyStatusPath });
    el.recordId = 'a01000000000001AAA';
    Object.assign(el, props);
    document.body.appendChild(el);
    getObjectInfo.emit(FATIGUE_INFO);
    getRecord.emit(record(status, null, WITH_CONTACT));
    await flush();
    getPicklistValuesByRecordType.emit(PICKLISTS);
    await flush();
    await flush();
    return el;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

const OBJECT_INFO = {
    defaultRecordTypeId: '012000000000000AAA',
    fields: {
        Status__c: { label: 'Status', updateable: true },
        Status_Reason__c: { label: 'Status Reason', updateable: true }
    }
};

// Statuses as they are in the org: one Published/Active value, no 'In Legal Review'.
const STATUSES = ['Proposed', 'In Progress', 'On Hold', 'Published/Active', 'Cancelled'];
// Status_Reason__c depends on Status__c: Cancelled has two reasons, In Legal Review one.
const PICKLISTS = {
    picklistFieldValues: {
        Status__c: { controllerValues: {}, values: STATUSES.map((v) => ({ label: v, value: v, validFor: [] })) },
        Status_Reason__c: {
            controllerValues: Object.fromEntries(STATUSES.map((v, i) => [v, i])),
            values: [
                { label: 'Customer declined', value: 'Customer declined', validFor: [4] },
                { label: 'Legal blocked', value: 'Legal blocked', validFor: [2, 4] }
            ]
        }
    }
};

function record(status, reason = null, extra = {}) {
    const fields = {
        Status__c: { value: status, displayValue: status },
        Status_Reason__c: { value: reason, displayValue: reason }
    };
    Object.entries(extra).forEach(([k, v]) => {
        fields[k] = { value: v, displayValue: null };
    });
    return { id: 'a01000000000001AAA', recordTypeId: '012000000000000AAA', fields };
}

async function render(status, reason, extra, props = {}) {
    const el = createElement('c-advocacy-status-path', { is: AdvocacyStatusPath });
    el.recordId = 'a01000000000001AAA';
    Object.assign(el, props);
    document.body.appendChild(el);
    getObjectInfo.emit(OBJECT_INFO);
    getRecord.emit(record(status, reason, extra));
    await flush();
    getPicklistValuesByRecordType.emit(PICKLISTS);
    await flush();
    return el;
}

const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => [...el.shadowRoot.querySelectorAll(sel)];
const phases = (el) => qa(el, 'li.slds-path__item');
const phaseNames = (el) => qa(el, '.slds-path__title').map((t) => t.textContent);
const phaseLink = (el, name) => qa(el, 'a.slds-path__link').find((a) => a.querySelector('.slds-path__title').textContent === name);
const chips = (el) => qa(el, 'button.chip');
const chip = (el, label) => chips(el).find((c) => c.textContent.trim().startsWith(label));
const card = (el) => q(el, 'article');
const stepsText = (el) => qa(el, '.next-steps-list li').map((li) => li.textContent.trim());

describe('c-advocacy-status-path', () => {
    afterEach(() => {
        while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
        jest.clearAllMocks();
    });

    it('fatigue: a red banner at the top with the counted acts and suggested contacts', async () => {
        const el = await renderFatigue('In Progress', FATIGUE);
        expect(getFatigue).toHaveBeenCalledWith({ actId: 'a01000000000001AAA', months: 6, threshold: 3, excludedStatuses: ['Cancelled'] });
        const banner = q(el, 'section.fatigue');
        expect(banner.className).toContain('fatigue_red');
        expect(banner.getAttribute('role')).toBe('alert');
        // First thing in the card
        expect(q(el, '.card-inner').firstElementChild === banner || q(el, '.card-inner section') === banner).toBe(true);
        expect(banner.querySelector('.fat-title').textContent).toBe('Contact fatigue: Priya Shah has been asked 3 times in 6 months');
        expect(banner.querySelector('.fat-sub').textContent).toContain('consider someone else at Kestrel Financial');
        expect(qa(el, '.fat-history li').length).toBe(2);
        expect(qa(el, '.fat-history li')[1].textContent).toContain('This act');
        const alts = qa(el, 'li.alt');
        expect(alts.map((a) => a.querySelector('.alt-name a').textContent)).toEqual(['Marcus Feld', 'Aisha Rahman']);
        expect(alts[0].className).toContain('alt_best');
        expect(alts[0].querySelector('.alt-title').textContent).toBe('CIO · Never asked');
        expect([...alts[0].querySelectorAll('.why')].map((w) => w.textContent)).toEqual(['Not asked before', 'C-level']);
        expect(q(el, '.fat-badge').textContent).toBe('Asked 3× in 6 months');
        expect(stepsText(el).join(' ')).toContain('Pause new asks to Priya Shah');
    });

    it('fatigue: amber one below the limit; nothing when under it or when the act is published', async () => {
        let el = await renderFatigue('In Progress', { ...FATIGUE, count: 2, level: 'near' });
        expect(q(el, 'section.fatigue').className).toContain('fatigue_amber');
        expect(q(el, '.fat-sub').textContent).toBe('2 acts in 6 months. One more reaches the limit of 3.');
        expect(q(el, '.fat-badge')).toBeNull();
        document.body.removeChild(el);

        el = await renderFatigue('In Progress', { ...FATIGUE, count: 1, level: 'ok' });
        expect(q(el, 'section.fatigue')).toBeNull();
        document.body.removeChild(el);

        el = await renderFatigue('Published/Active', FATIGUE);
        expect(q(el, 'section.fatigue')).toBeNull();
    });

    it('fatigue: Reassign asks to confirm, then changes the contact, resets consent and adds a note', async () => {
        const el = await renderFatigue('In Progress', FATIGUE);
        qa(el, 'li.alt lightning-button')[0].click();
        await flush();
        const confirm = q(el, '.confirm');
        expect(confirm.querySelector('.confirm-title').textContent).toBe('Reassign this act to Marcus Feld?');
        const checks = [...confirm.querySelectorAll('lightning-input')];
        expect(checks.map((c) => c.checked)).toEqual([true, true]);
        expect(q(el, 'li.alt')).toBeNull();

        const [, reassign] = [...confirm.querySelectorAll('lightning-button')];
        reassign.click();
        await flush();
        const fields = updateRecord.mock.calls[0][0].fields;
        expect(fields.Contact__c).toBe('003000000000002AAA');
        expect(fields.Consent__c).toBeNull();
        expect(fields.Description__c).toMatch(/^Video shoot pencilled\.\n\nReassigned from Priya Shah \(contact fatigue\), .+\.$/);
    });

    it('fatigue: unticking the options keeps consent and the description; another contact can be chosen', async () => {
        const el = await renderFatigue('In Progress', FATIGUE);
        q(el, 'button.link-btn').click();
        await flush();
        const combo = q(el, '.chooser lightning-combobox');
        expect(combo.options.map((o) => o.label)).toEqual(['Marcus Feld (CIO)', 'Aisha Rahman (Head of Intelligent Automation)', 'Busy Person (CFO) · asked 4× in 6 months']);
        combo.dispatchEvent(new CustomEvent('change', { detail: { value: '003000000000004AAA' } }));
        await flush();
        expect(q(el, '.confirm-warning').textContent).toBe('Busy Person has also been asked 4 times in 6 months.');
        [...q(el, '.confirm').querySelectorAll('lightning-input')].forEach((c) => {
            c.checked = false;
            c.dispatchEvent(new CustomEvent('change'));
        });
        await flush();
        [...q(el, '.confirm').querySelectorAll('lightning-button')][1].click();
        await flush();
        expect(updateRecord).toHaveBeenCalledWith({ fields: { Id: 'a01000000000001AAA', Contact__c: '003000000000004AAA' } });
    });

    it('fatigue can be hidden in App Builder', async () => {
        const el = await renderFatigue('In Progress', FATIGUE, { hideFatigue: true });
        expect(getFatigue).not.toHaveBeenCalled();
        expect(q(el, 'section.fatigue')).toBeNull();
    });

    it('with no settings, groups statuses by colour straight from the Status__c picklist', async () => {
        const el = await render('In Progress');
        expect(phaseNames(el)).toEqual(['In progress', 'On Hold', 'Published/Active', 'Cancelled']);
        expect(phaseLink(el, 'In progress').title).toBe('In progress: Proposed, In Progress');
        expect(chips(el).map((c) => c.textContent.trim())).toEqual(['Proposed (done)', 'In Progress (current status)']);
        expect(card(el).className).toContain('path-card_default');
        expect(q(el, '.phase-warning')).toBeNull();
    });

    it('Published/Active is one green status', async () => {
        const el = await render('Published/Active');
        expect(card(el).className).toContain('path-card_green');
        expect(phases(el)[2].className).toContain('slds-is-won');
        expect(phases(el)[0].className).toContain('slds-is-complete');
        expect(chips(el).length).toBe(0);
    });

    it('On Hold is orange', async () => {
        const el = await render('On Hold');
        expect(card(el).className).toContain('path-card_orange');
        expect(phases(el)[1].className).toContain('is-orange');
    });

    it('Cancelled is red and shows its reason', async () => {
        const el = await render('Cancelled', 'Customer declined');
        expect(card(el).className).toContain('path-card_red');
        expect(phases(el)[3].className).toContain('slds-is-lost');
        expect(el.shadowRoot.textContent).toContain('Customer declined');
    });

    it('clicking Cancelled opens a required reason straight away and saves both fields', async () => {
        const el = await render('In Progress');
        phaseLink(el, 'Cancelled').click();
        await flush();
        const combo = q(el, '.reason-editor lightning-combobox');
        expect(combo.required).toBe(true);
        expect(combo.options.map((o) => o.value)).toEqual(['Customer declined', 'Legal blocked']);
        expect(q(el, '.action-row')).toBeNull();
        const save = qa(el, '.editor-buttons lightning-button').find((b) => b.variant === 'brand');
        expect(save.label).toBe('Save as Cancelled');
        expect(save.disabled).toBe(true);
        combo.dispatchEvent(new CustomEvent('change', { detail: { value: 'Customer declined' } }));
        await flush();
        save.click();
        await flush();
        expect(updateRecord).toHaveBeenCalledWith({
            fields: { Id: 'a01000000000001AAA', Status__c: 'Cancelled', Status_Reason__c: 'Customer declined' }
        });
    });

    it('clicking On Hold opens its dependent reasons, not required', async () => {
        const el = await render('In Progress');
        phaseLink(el, 'On Hold').click();
        await flush();
        const combo = q(el, '.reason-editor lightning-combobox');
        expect(combo.options.map((o) => o.value)).toEqual(['Legal blocked']);
        expect(combo.required).toBe(false);
    });

    it('clicking Published/Active shows the button at the bottom and saves, clearing a dependent reason', async () => {
        const el = await render('In Progress');
        phaseLink(el, 'Published/Active').click();
        await flush();
        expect(q(el, '.reason-editor')).toBeNull();
        const inner = q(el, '.card-inner');
        expect(inner.lastElementChild.className).toContain('action-row');
        const button = q(el, '.action-row lightning-button');
        expect(button.label).toBe('Mark as Current Status');
        button.click();
        await flush();
        expect(updateRecord).toHaveBeenCalledWith({
            fields: { Id: 'a01000000000001AAA', Status__c: 'Published/Active', Status_Reason__c: null }
        });
    });

    it('Mark Status as Complete moves to the next status', async () => {
        const el = await render('Proposed');
        const button = q(el, '.action-row lightning-button');
        expect(button.label).toBe('Mark Status as Complete');
        button.click();
        await flush();
        expect(updateRecord).toHaveBeenCalledWith({
            fields: { Id: 'a01000000000001AAA', Status__c: 'In Progress', Status_Reason__c: null }
        });
    });

    it('uses a Phases setting when given, warning about names that are not statuses', async () => {
        const el = await render('In Progress', null, {}, { phases: 'Plan: Proposed | Prepare: In Progress, In Legal Review | Live: Published/Active | Closed: Cancelled' });
        // "On Hold" isn't listed: it gets its own step after Prepare
        expect(phaseNames(el)).toEqual(['Plan', 'Prepare', 'On Hold', 'Live', 'Closed']);
        expect(q(el, '.phase-warning').textContent).toBe('Phases setting: “In Legal Review” is not a Status value.');
    });

    it('colour settings override the guess when filled in', async () => {
        const el = await render('In Progress', null, {}, { orangeStatuses: 'In Progress' });
        expect(card(el).className).toContain('path-card_orange');
    });

    it('suggests next steps using the description', async () => {
        const el = await render('On Hold', null, {
            Description__c: '<p>Quote for the Q1 press release. Waiting on Legal to approve the wording.</p><p>Customer wants it anonymised, no logo.</p>',
            Type__c: 'PR quote',
            Consent__c: 'Pending legal',
            Contact__c: '003000000000001AAA'
        });
        const steps = stepsText(el);
        expect(steps[0]).toBe('Follow up on consent before publishing.');
        expect(steps).toContain('From the description: “Waiting on Legal to approve the wording.”');
        expect(steps.some((t) => t.includes('anonymity'))).toBe(true);
    });

    it('shows arrows only when the path overflows', async () => {
        const el = await render('Proposed');
        expect(qa(el, '.scroll-button').length).toBe(0);
        const vp = q(el, '.path-viewport');
        let scrollLeft = 0;
        Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 300 });
        Object.defineProperty(vp, 'scrollWidth', { configurable: true, get: () => 900 });
        Object.defineProperty(vp, 'scrollLeft', { configurable: true, get: () => scrollLeft, set: (v) => { scrollLeft = v; } });
        vp.dispatchEvent(new CustomEvent('scroll'));
        await flush();
        const buttons = qa(el, '.scroll-button');
        expect(buttons.length).toBe(2);
        buttons[1].click();
        await flush();
        expect(scrollLeft).toBe(240);
    });

    it('arrow keys move between phases; Enter on Cancelled opens the reason picker', async () => {
        const el = await render('Proposed');
        phaseLink(el, 'In progress').dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
        await flush();
        await frame();
        const cancelled = phaseLink(el, 'Cancelled');
        expect(cancelled.getAttribute('aria-selected')).toBe('true');
        cancelled.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        await flush();
        expect(q(el, '.reason-editor')).not.toBeNull();
    });
});
