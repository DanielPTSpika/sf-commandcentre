/**
 * Contact fatigue for one Act of Advocacy, for the Advocacy Status Path.
 *
 * Same rule as the Command Centre: a contact is fatigued when they have at least `threshold`
 * acts dated in the last `months` months (up to today), not counting cancelled-type statuses.
 * One below the threshold is "near" the limit.
 *
 * Also suggests other contacts at the same account: fewest recent acts first, never-asked first,
 * then the most senior (from Title), then the longest since they were last asked.
 */
public with sharing class AdvocacyContactFatigueController {
    private static final String OBJ = 'Act_of_Advocacy__c';
    private static final Integer SUGGESTIONS = 3;
    private static final Integer CONTACT_LIMIT = 200;

    public class Result {
        @AuraEnabled public Id contactId;
        @AuraEnabled public String contactName;
        @AuraEnabled public Id accountId;
        @AuraEnabled public String accountName;
        @AuraEnabled public Integer count = 0;
        @AuraEnabled public Integer threshold;
        @AuraEnabled public Integer months;
        @AuraEnabled public String level = 'none';   // none (no contact), ok, near, over
        @AuraEnabled public Boolean canReassign = false;
        @AuraEnabled public List<HistoryItem> history = new List<HistoryItem>();
        @AuraEnabled public List<Candidate> suggestions = new List<Candidate>();
        @AuraEnabled public List<Candidate> others = new List<Candidate>();   // everyone else at the account
    }

    public class HistoryItem {
        @AuraEnabled public Id recordId;
        @AuraEnabled public String name;
        @AuraEnabled public String actType;
        @AuraEnabled public String status;
        @AuraEnabled public Date actDate;
        @AuraEnabled public Boolean isThis = false;
        @AuraEnabled public Boolean counted = false;
    }

    public class Candidate {
        @AuraEnabled public Id contactId;
        @AuraEnabled public String name;
        @AuraEnabled public String title;
        @AuraEnabled public Integer recentCount = 0;
        @AuraEnabled public Integer totalCount = 0;
        @AuraEnabled public Date lastAsked;
        @AuraEnabled public Integer seniority = 0;
        @AuraEnabled public Boolean fatigued = false;
        @AuraEnabled public Boolean best = false;
        @AuraEnabled public List<Reason> reasons = new List<Reason>();
    }

    public class Reason {
        @AuraEnabled public String label;
        @AuraEnabled public Boolean positive = false;
        public Reason(String label, Boolean positive) {
            this.label = label;
            this.positive = positive;
        }
    }

    @AuraEnabled
    public static Result getFatigue(Id actId, Integer months, Integer threshold, List<String> excludedStatuses) {
        try {
            return build(actId, months == null || months < 1 ? 6 : months, threshold == null || threshold < 1 ? 3 : threshold, excludedStatuses);
        } catch (Exception e) {
            AuraHandledException ex = new AuraHandledException(e.getMessage());
            ex.setMessage(e.getMessage());
            throw ex;
        }
    }

    private static Result build(Id actId, Integer months, Integer threshold, List<String> excludedStatuses) {
        Result res = new Result();
        res.months = months;
        res.threshold = threshold;
        Map<String, Schema.SObjectField> fields = Schema.SObjectType.Act_of_Advocacy__c.fields.getMap();
        if (!fields.containsKey('contact__c')) return res;
        res.canReassign = fields.get('contact__c').getDescribe().isUpdateable();

        Boolean hasDate = readable(fields, 'date__c');
        Boolean dateIsDatetime = hasDate && fields.get('date__c').getDescribe().getType() == Schema.DisplayType.DATETIME;
        Boolean hasType = readable(fields, 'type__c');
        Boolean hasAccount = readable(fields, 'account__c');
        Boolean hasTitle = Schema.SObjectType.Contact.fields.Title.isAccessible();

        Set<String> excluded = new Set<String>();
        if (excludedStatuses != null) {
            for (String s : excludedStatuses) if (s != null) excluded.add(s.toLowerCase());
        }

        // ---- the act
        List<String> sel = new List<String>{ 'Id', 'Name', 'Status__c', 'Contact__c', 'Contact__r.Name', 'Contact__r.AccountId' };
        if (hasDate) sel.add('Date__c');
        if (hasType) sel.add('Type__c');
        if (hasAccount) {
            sel.add('Account__c');
            sel.add('Account__r.Name');
        }
        List<SObject> acts = Database.queryWithBinds(
            'SELECT ' + String.join(sel, ', ') + ' FROM ' + OBJ + ' WHERE Id = :actId LIMIT 1',
            new Map<String, Object>{ 'actId' => actId }, AccessLevel.USER_MODE);
        if (acts.isEmpty()) return res;
        SObject act = acts[0];
        res.contactId = (Id) act.get('Contact__c');
        SObject contactRel = act.getSObject('Contact__r');
        res.contactName = contactRel == null ? null : (String) contactRel.get('Name');
        res.accountId = hasAccount ? (Id) act.get('Account__c') : null;
        SObject accountRel = hasAccount ? act.getSObject('Account__r') : null;
        res.accountName = accountRel == null ? null : (String) accountRel.get('Name');
        if (res.accountId == null && contactRel != null) res.accountId = (Id) contactRel.get('AccountId');

        // ---- everyone at the account (the current contact included, for the count)
        Map<Id, Candidate> people = new Map<Id, Candidate>();
        if (res.accountId != null) {
            String contactSoql = 'SELECT Id, Name' + (hasTitle ? ', Title' : '') + ' FROM Contact WHERE AccountId = :accId ORDER BY Name LIMIT ' + CONTACT_LIMIT;
            for (SObject c : Database.queryWithBinds(contactSoql, new Map<String, Object>{ 'accId' => res.accountId }, AccessLevel.USER_MODE)) {
                Candidate cand = new Candidate();
                cand.contactId = c.Id;
                cand.name = (String) c.get('Name');
                cand.title = hasTitle ? (String) c.get('Title') : null;
                cand.seniority = AdvocacyCommandCentreController.titleLevel(cand.title);
                people.put(c.Id, cand);
            }
        }
        if (res.contactId != null && !people.containsKey(res.contactId)) {
            Candidate cur = new Candidate();
            cur.contactId = res.contactId;
            cur.name = res.contactName;
            people.put(res.contactId, cur);
        }
        if (res.contactId == null) {
            res.level = 'none';
        }

        // ---- their acts
        Date todayDate = Date.today();
        Date windowStart = todayDate.addMonths(-months);
        if (!people.isEmpty() && hasDate) {
            Set<Id> ids = people.keySet();
            List<String> actSel = new List<String>{ 'Id', 'Name', 'Status__c', 'Contact__c', 'Date__c' };
            if (hasType) actSel.add('Type__c');
            for (SObject a : Database.queryWithBinds(
                    'SELECT ' + String.join(actSel, ', ') + ' FROM ' + OBJ + ' WHERE Contact__c IN :ids AND Date__c != null ORDER BY Date__c DESC LIMIT 5000',
                    new Map<String, Object>{ 'ids' => ids }, AccessLevel.USER_MODE)) {
                String status = (String) a.get('Status__c');
                if (status != null && excluded.contains(status.toLowerCase())) continue;
                Date d = asDate(a.get('Date__c'), dateIsDatetime);
                Candidate p = people.get((Id) a.get('Contact__c'));
                if (p == null || d == null) continue;
                Boolean counted = d >= windowStart && d <= todayDate;
                if (d <= todayDate) {
                    p.totalCount++;
                    if (p.lastAsked == null || d > p.lastAsked) p.lastAsked = d;
                }
                if (counted) p.recentCount++;
                if (p.contactId == res.contactId && (counted || a.Id == actId)) {
                    res.history.add(history(a, d, hasType, a.Id == actId, counted));
                }
            }
        }

        // This act always appears in the list, even when it's undated or in the future.
        if (res.contactId != null) {
            Boolean listed = false;
            for (HistoryItem h : res.history) if (h.isThis) listed = true;
            if (!listed) {
                Date d = hasDate ? asDate(act.get('Date__c'), dateIsDatetime) : null;
                res.history.add(history(act, d, hasType, true, false));
            }
            res.count = people.get(res.contactId).recentCount;
            res.level = res.count >= threshold ? 'over' : res.count == threshold - 1 ? 'near' : 'ok';
        }

        // ---- other contacts: suggestions and the full list
        List<Candidate> others = new List<Candidate>();
        for (Candidate c : people.values()) {
            if (c.contactId == res.contactId) continue;
            c.fatigued = c.recentCount >= threshold;
            c.reasons = reasons(c, months);
            others.add(c);
        }
        sortCandidates(others);
        for (Candidate c : others) {
            if (!c.fatigued && res.suggestions.size() < SUGGESTIONS) res.suggestions.add(c);
        }
        if (!res.suggestions.isEmpty()) res.suggestions[0].best = true;
        res.others = others;
        return res;
    }

    private static HistoryItem history(SObject a, Date d, Boolean hasType, Boolean isThis, Boolean counted) {
        HistoryItem h = new HistoryItem();
        h.recordId = a.Id;
        h.name = (String) a.get('Name');
        h.actType = hasType ? (String) a.get('Type__c') : null;
        if (h.actType != null) h.actType = h.actType.replace(';', ', ');
        h.status = (String) a.get('Status__c');
        h.actDate = d;
        h.isThis = isThis;
        h.counted = counted;
        return h;
    }

    private static List<Reason> reasons(Candidate c, Integer months) {
        List<Reason> out = new List<Reason>();
        if (c.totalCount == 0) out.add(new Reason('Not asked before', true));
        else if (c.recentCount == 0) out.add(new Reason('Not asked in ' + months + ' months', true));
        else out.add(new Reason(c.recentCount + (c.recentCount == 1 ? ' act' : ' acts') + ' in ' + months + ' months', false));
        if (c.seniority == 3) out.add(new Reason('C-level', true));
        else if (c.seniority == 2) out.add(new Reason('VP / Head of', true));
        else if (c.seniority == 1) out.add(new Reason('Director', true));
        else out.add(new Reason(String.isBlank(c.title) ? 'No title' : 'Not senior', false));
        return out;
    }

    /** Fewest recent acts, then never asked, then most senior, then longest since last asked, then name. */
    @TestVisible
    private static Integer compareCandidates(Candidate a, Candidate b) {
        if (a.recentCount != b.recentCount) return a.recentCount < b.recentCount ? -1 : 1;
        Boolean aNever = a.totalCount == 0;
        Boolean bNever = b.totalCount == 0;
        if (aNever != bNever) return aNever ? -1 : 1;
        if (a.seniority != b.seniority) return a.seniority > b.seniority ? -1 : 1;
        if (a.lastAsked != b.lastAsked) {
            if (a.lastAsked == null) return -1;
            if (b.lastAsked == null) return 1;
            return a.lastAsked < b.lastAsked ? -1 : 1;
        }
        String an = a.name == null ? '' : a.name;
        String bn = b.name == null ? '' : b.name;
        return an.compareTo(bn);
    }

    private static void sortCandidates(List<Candidate> items) {
        for (Integer i = 1; i < items.size(); i++) {
            Candidate cur = items[i];
            Integer j = i - 1;
            while (j >= 0 && compareCandidates(items[j], cur) > 0) {
                items[j + 1] = items[j];
                j--;
            }
            items[j + 1] = cur;
        }
    }

    private static Boolean readable(Map<String, Schema.SObjectField> fields, String name) {
        return fields.containsKey(name) && fields.get(name).getDescribe().isAccessible();
    }

    private static Date asDate(Object value, Boolean isDatetime) {
        if (value == null) return null;
        return isDatetime ? ((Datetime) value).date() : (Date) value;
    }
}
