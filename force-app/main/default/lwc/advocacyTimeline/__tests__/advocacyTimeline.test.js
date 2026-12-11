import { createElement } from 'lwc';
import AdvocacyTimeline from 'c/advocacyTimeline';
import getTimeline from '@salesforce/apex/AdvocacyTimelineController.getTimeline';

jest.mock(
    '@salesforce/apex/AdvocacyTimelineController.getTimeline',
    () => ({ default: jest.fn() }),
    { virtual: true }
);

// Capture navigation calls
const mockNavigate = jest.fn();
jest.mock('lightning/navigation', () => {
    const Navigate = Symbol('Navigate');
    const NavigationMixin = (Base) =>
        class extends Base {
            [Navigate](pageRef) {
                mockNavigate(pageRef);
            }
        };
    NavigationMixin.Navigate = Navigate;
    NavigationMixin.GenerateUrl = Symbol('GenerateUrl');
    return { NavigationMixin };
});

jest.mock('lightning/pageReferenceUtils', () => ({
    encodeDefaultFieldValues: (values) => Object.entries(values).map(([k, v]) => `${k}=${v}`).join(',')
}));

const SAMPLE = {
    items: [
        { id: 'a01000000000001AAA', name: 'AOA-0001', actType: 'Reference call', status: 'Published', actDate: '2026-08-14', contactId: '003000000000001AAA', contactName: 'Priya Shah', opportunityId: '006000000000001AAA', opportunityName: 'Meridian Bank', contentUrl: 'https://example.com/notes', consent: 'true', tier: 'Tier 1', tierRank: 0, description: 'Reference call for the Meridian Bank deal.' },
        { id: 'a01000000000002AAA', name: 'AOA-0002', actType: 'PR quote', status: 'In legal review', actDate: '2026-11-12', contactId: '003000000000001AAA', contactName: 'Priya Shah', opportunityId: null, opportunityName: null, contentUrl: 'www.example.com/draft', consent: 'Pending legal', tier: 'Tier 3', tierRank: 2 },
        { id: 'a01000000000003AAA', name: 'AOA-0003', actType: 'Case study', status: 'Proposed', actDate: '2027-01-15', contactId: null, contactName: null, opportunityId: null, opportunityName: null, contentUrl: 'javascript:alert(1)', consent: 'false' }
    ],
    totalCount: 3,
    fatigue: [{ contactId: '003000000000001AAA', contactName: 'Priya Shah', askCount: 3 }],
    consent: 'Name;Logo;Quotes',
    relationshipName: 'Acts_of_Advocacy__r',
    warnings: [],
    parentObject: 'Account',
    hasTier: true,
    parentAccountId: '001000000000001AAA'
};

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('c-advocacy-timeline', () => {
    afterEach(() => { while (document.body.firstChild) document.body.removeChild(document.body.firstChild); jest.clearAllMocks(); });

    it('stops the spinner and renders acts when data arrives', async () => {
        getTimeline.mockResolvedValue(SAMPLE);
        const el = createElement('c-advocacy-timeline', { is: AdvocacyTimeline });
        el.recordId = '001000000000001AAA';
        const errors = [];
        window.addEventListener('error', (e) => errors.push(e.message));
        document.body.appendChild(el);
        await flush(); await flush();
        expect(errors).toEqual([]);
        expect(el.shadowRoot.querySelector('lightning-spinner')).toBeNull();
        expect(el.shadowRoot.querySelectorAll('li.col').length).toBe(4); // 3 acts + today

        // Tier badge per act, strongest for the highest tier; none when the act has no tier
        const tiers = [...el.shadowRoot.querySelectorAll('.tier-badge')];
        expect(tiers.map((t) => t.textContent)).toEqual(['Priority: Tier 1', 'Priority: Tier 3', 'Priority: No tier']);
        expect(tiers[0].className).toContain('tier-badge_1');
        expect(tiers[1].className).toContain('tier-badge_3');
        expect(tiers[2].className).toContain('tier-badge_none');

        // content links: full URL and bare domain shown, javascript: rejected
        const links = [...el.shadowRoot.querySelectorAll('a.act-link')].map((a) => a.getAttribute('href'));
        expect(links).toEqual(['https://example.com/notes', 'https://www.example.com/draft']);

        // contact is a link to the Contact record
        const contacts = el.shadowRoot.querySelectorAll('a.act-contact');
        expect(contacts.length).toBe(2);
        expect(contacts[0].dataset.id).toBe('003000000000001AAA');

        // per-act consent
        const consent = [...el.shadowRoot.querySelectorAll('p.act-consent')].map((p) => p.textContent.trim());
        expect(consent).toEqual(['Consent given', 'Consent: Pending legal', 'No consent']);

        // each act has its own arrow; all collapsed by default
        const toggles = el.shadowRoot.querySelectorAll('button.act-toggle');
        expect(toggles.length).toBe(3);
        expect([...toggles].every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true);
        expect(el.shadowRoot.querySelectorAll('.act-panel').length).toBe(0);

        // open the first act only
        toggles[0].click();
        await flush();
        const panels = el.shadowRoot.querySelectorAll('.act-panel');
        expect(panels.length).toBe(1);
        expect(el.shadowRoot.querySelectorAll('button.act-toggle')[0].getAttribute('aria-expanded')).toBe('true');
        expect(panels[0].querySelector('lightning-formatted-text').value).toBe('Reference call for the Meridian Bank deal.');
        const steps1 = [...panels[0].querySelectorAll('.next-steps li')].map((li) => li.textContent);
        expect(steps1.length).toBeGreaterThan(0);
        expect(steps1.length).toBeLessThanOrEqual(3);
        expect(steps1[0]).toContain('Share the link');

        // open the third (future, no contact, no consent) act
        el.shadowRoot.querySelectorAll('button.act-toggle')[2].click();
        await flush();
        const panel3 = el.shadowRoot.querySelectorAll('.act-panel')[1];
        const steps3 = [...panel3.querySelectorAll('.next-steps li')].map((li) => li.textContent);
        expect(steps3[0]).toContain('consent was not given');
        expect(steps3).toContain('Choose a contact for this act.');

        // close the first again
        el.shadowRoot.querySelectorAll('button.act-toggle')[0].click();
        await flush();
        expect(el.shadowRoot.querySelectorAll('.act-panel').length).toBe(1);
    });

    it('stops the spinner on an Apex error', async () => {
        getTimeline.mockRejectedValue({ body: { message: 'Boom' } });
        const el = createElement('c-advocacy-timeline', { is: AdvocacyTimeline });
        el.recordId = '001000000000001AAA';
        document.body.appendChild(el);
        await flush(); await flush();
        expect(el.shadowRoot.querySelector('lightning-spinner')).toBeNull();
        expect(el.shadowRoot.textContent).toContain('Boom');
    });

    it('on a Contact page shows the account, contact fatigue wording and contact defaults for New', async () => {
        const items = SAMPLE.items.map((i) => ({ ...i, accountId: '001000000000009AAA', accountName: 'Kestrel Financial' }));
        getTimeline.mockResolvedValue({ ...SAMPLE, items, parentObject: 'Contact', parentAccountId: '001000000000009AAA', relationshipName: 'Acts_of_Advocacy_Contact__r' });
        const el = createElement('c-advocacy-timeline', { is: AdvocacyTimeline });
        el.recordId = '003000000000001AAA';
        document.body.appendChild(el);
        await flush(); await flush();

        expect(getTimeline).toHaveBeenCalledWith(expect.objectContaining({ recordId: '003000000000001AAA' }));
        const people = el.shadowRoot.querySelectorAll('a.act-contact');
        expect(people.length).toBe(3);
        expect(people[0].textContent).toBe('Kestrel Financial');
        expect(people[0].dataset.id).toBe('001000000000009AAA');
        expect(el.shadowRoot.textContent).toContain('This contact has been asked 3 times');

        el.shadowRoot.querySelector('lightning-button').click();
        const nav = mockNavigate.mock.calls[0][0];
        expect(nav.attributes.objectApiName).toBe('Act_of_Advocacy__c');
        expect(nav.state.defaultFieldValues).toBe('Contact__c=003000000000001AAA,Account__c=001000000000009AAA');
    });
});
