/*
 * Shared rules for Acts of Advocacy, used by advocacyTimeline and advocacyStatusPath.
 *
 * suggestNextSteps() combines three sources, in this order:
 *   1. consent blockers (always first: they stop work going out)
 *   2. the Description: action-like sentences quoted back, plus hints from keywords
 *   3. rules on status, age, content link, contact and fatigue
 * Edit the wording, keywords and limits below to suit the team.
 */

// ---------------------------------------------------------------- consent

const CONSENT_YES = ['true', 'yes', 'given', 'granted', 'approved', 'received', 'signed', 'full', 'all'];
const CONSENT_NO = ['false', 'no', 'not given', 'declined', 'denied', 'refused', 'withdrawn', 'revoked', 'none'];

/** Works for a checkbox ("true"/"false") or a picklist/text value. */
export function consentView(value) {
    if (value === null || value === undefined || value === '') return null;
    const v = String(value).trim().toLowerCase();
    if (CONSENT_NO.some((w) => v === w || v.startsWith(w + ' '))) {
        return { state: 'no', label: v === 'false' ? 'No consent' : `Consent: ${value}`, icon: 'utility:close', cls: 'act-consent act-consent_no' };
    }
    if (CONSENT_YES.some((w) => v === w || v.startsWith(w + ' '))) {
        return { state: 'yes', label: v === 'true' ? 'Consent given' : `Consent: ${value}`, icon: 'utility:check', cls: 'act-consent act-consent_yes' };
    }
    return { state: 'pending', label: `Consent: ${value}`, icon: 'utility:clock', cls: 'act-consent act-consent_pending' };
}

// ---------------------------------------------------------------- status

// Colours are read from the Status__c values themselves, word by word, so "Published/Active" is green.
// The same word lists are used in AdvocacyCommandCentreController.cls; keep them in step.
const GREEN_WORDS = new Set(['published', 'publish', 'active', 'complete', 'completed', 'live', 'done', 'delivered']);
const RED_WORDS = new Set(['cancelled', 'canceled', 'cancel', 'declined', 'rejected', 'withdrawn', 'lost']);
const ORANGE_WORDS = new Set(['hold', 'pending', 'review', 'waiting', 'wait', 'approval', 'legal', 'blocked', 'paused']);

function wordsOf(value) {
    return String(value || '')
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter(Boolean);
}

function exactList(text) {
    const list = String(text || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    return list.length ? list : null;
}

/**
 * 'green' | 'orange' | 'red' | 'default' for a Status__c value.
 * lists.green / lists.orange / lists.red: optional comma-separated exact values that replace the guess for that colour.
 */
export function statusColour(value, lists = {}) {
    const lv = String(value || '').trim().toLowerCase();
    const w = wordsOf(value);
    const hit = (set) => w.some((x) => set.has(x));
    const red = exactList(lists.red);
    const green = exactList(lists.green);
    const orange = exactList(lists.orange);
    if (red ? red.includes(lv) : hit(RED_WORDS)) return 'red';
    if (green ? green.includes(lv) : hit(GREEN_WORDS)) return 'green';
    if (orange ? orange.includes(lv) : hit(ORANGE_WORDS)) return 'orange';
    return 'default';
}

/** 'done' | 'inProgress' | 'cancelled' | 'planned'. */
export function statusStage(status, lists = {}) {
    const colour = statusColour(status, lists);
    if (colour === 'red') return 'cancelled';
    if (colour === 'green') return 'done';
    if (colour === 'orange') return 'inProgress';
    const w = wordsOf(status);
    if (['progress', 'draft', 'drafting', 'production', 'scheduled', 'interview', 'writing'].some((x) => w.includes(x))) return 'inProgress';
    return 'planned';
}

// ---------------------------------------------------------------- description

const MAX_QUOTES = 2;
const QUOTE_LENGTH = 140;

// Sentences that read like an action, a wait or a deadline are quoted back.
const ACTION_PATTERN = new RegExp(
    '\\b(' +
        [
            'needs? to', 'needed to', 'next steps?', 'follow[- ]?up', 'awaiting', 'waiting (for|on)', 'pending',
            'blocked', 'to ?do', 'action', 'tbc', 'tbd', 'chase', 'send', 'schedule', 'book', 'confirm', 'due',
            'deadline', 'by (mon|tues|wednes|thurs|fri|satur|sun)day', 'by (end of|eo[dwmq])', 'asap'
        ].join('|') +
        ')\\b',
    'i'
);

// Keywords anywhere in the description add a hint.
const DESCRIPTION_HINTS = [
    { words: ['embargo'], text: 'The description mentions an embargo: check the date before anything goes out.' },
    { words: ['anonym', 'no logo', 'without logo', 'without the logo', 'unnamed', 'not be named', 'no name'], text: 'The description asks for anonymity: use it without the customer’s name or logo.' },
    { words: ['legal', 'contract', 'nda', 'msa'], text: 'The description mentions legal or contract terms: confirm sign-off with Legal.' },
    { words: ['approv', 'sign-off', 'sign off'], text: 'Get the approval mentioned in the description before publishing.' },
    { words: ['translat', 'localis', 'localiz'], text: 'Arrange the translation mentioned in the description.' },
    { words: ['press release', 'journalist', 'media', ' pr '], text: 'Coordinate with PR on the press activity in the description.' },
    { words: ['fusion', 'webinar', 'conference', 'summit', 'keynote', 'panel'], text: 'Confirm the event details in the description: date, slot and travel.' },
    { words: ['video', 'filming', 'film crew', 'shoot'], text: 'Book the video shoot and check video consent.' },
    { words: [' ae ', 'account executive', 'csm', 'account team', 'account owner'], text: 'Loop in the account team named in the description.' }
];

function plainText(description) {
    return String(description || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h\d)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&rsquo;|&lsquo;/g, '’')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/[ \t]+/g, ' ')
        .trim();
}

function sentences(text) {
    return text
        .split(/\n+|(?<=[.!?])\s+/)
        .map((s) => s.trim().replace(/^[-•*]\s*/, ''))
        .filter((s) => s.length > 3);
}

function shorten(s) {
    return s.length > QUOTE_LENGTH ? `${s.slice(0, QUOTE_LENGTH - 1).trim()}…` : s;
}

/** Steps taken from the description: quoted action sentences, then keyword hints. */
export function stepsFromDescription(description) {
    const text = plainText(description);
    if (!text) return [];
    const steps = [];
    sentences(text)
        .filter((s) => ACTION_PATTERN.test(s))
        .slice(0, MAX_QUOTES)
        .forEach((s) => steps.push({ text: `From the description: “${shorten(s)}”`, fromDescription: true }));
    const padded = ` ${text.toLowerCase()} `;
    DESCRIPTION_HINTS.forEach((hint) => {
        if (hint.words.some((w) => padded.includes(w))) steps.push({ text: hint.text, fromDescription: true });
    });
    return steps;
}

// ---------------------------------------------------------------- next steps

const STALE_DAYS = 365;
const CHASE_DAYS = 14;

/**
 * @param ctx.item               { actType, contactName, contactId }
 * @param ctx.stage              from statusStage()
 * @param ctx.consentState       'yes' | 'no' | 'pending' | null
 * @param ctx.consentConfigured  true if a consent field is set up
 * @param ctx.fatigued           contact asked too often recently
 * @param ctx.ageDays            days since the act's date, or null
 * @param ctx.url                content link, or null
 * @param ctx.description        Description text (plain or rich), optional
 * @param max                    most steps to return
 * @returns [{ text, fromDescription }]
 */
export function suggestNextSteps(ctx, max = 3) {
    const { item, stage, consentState, consentConfigured, fatigued, ageDays, url, description } = ctx;
    const type = (item.actType || '').toLowerCase();
    const who = item.contactName || 'the contact';
    const steps = [];
    const add = (text, fromDescription = false) => steps.push({ text, fromDescription });

    // 1. consent blockers
    if (stage !== 'cancelled') {
        if (consentState === 'no') add('Don’t use this externally: consent was not given.');
        else if (consentConfigured && !consentState) add('Confirm consent before this is used externally.');
        else if (consentState === 'pending') add('Follow up on consent before publishing.');
    }

    // 2. the description
    stepsFromDescription(description).forEach((s) => steps.push(s));

    // 3. status rules
    if (stage === 'cancelled') {
        add('Record why it was cancelled so it shapes future asks.');
        if (fatigued) add(`Give ${who} a break before asking again.`);
    } else if (stage === 'done') {
        if (url) add('Share the link with the account’s AE and CSM.');
        else add('Add a link to the published content.');
        if (type.includes('call')) add(`Thank ${who} and log any follow-ups from the call.`);
        if (['case study', 'video', 'story'].some((w) => type.includes(w))) add('Reuse it: pull a quote for social posts or a sales deck.');
        if (ageDays !== null && ageDays !== undefined && ageDays > STALE_DAYS) add('Over a year old: check it’s still accurate or plan a refresh.');
    } else if (stage === 'inProgress') {
        if (ageDays !== null && ageDays !== undefined && ageDays > CHASE_DAYS) add(`In progress for ${ageDays} days: chase the approver.`);
        else add('Track approval and confirm the publish date.');
        if (!url) add('Attach the draft link so reviewers can find it.');
    } else {
        if (!item.contactId) add('Choose a contact for this act.');
        else if (fatigued) add(`${who} has been asked a lot recently: consider another contact.`);
        else add(`Confirm ${who} is willing and agree a date.`);
        add('Brief the account’s AE before reaching out.');
    }
    if (fatigued && stage !== 'planned' && stage !== 'cancelled') add(`Pause new asks to ${who} for now.`);

    const seen = new Set();
    return steps.filter((s) => (seen.has(s.text) ? false : seen.add(s.text))).slice(0, max);
}
