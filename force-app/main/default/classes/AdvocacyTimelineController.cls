/**
 * Server side of the advocacyTimeline Lightning Web Component.
 *
 * Returns the Acts of Advocacy (Act_of_Advocacy__c) for one Account or Contact, the
 * contacts who have been asked too often in a recent window (fatigue), and
 * the account-level consent value, if a consent field is configured.
 *
 * Only Account__c, Contact__c and Opportunity__c are assumed to exist on
 * Act_of_Advocacy__c. The type, status, date and content-link fields are
 * passed in from the component's Lightning App Builder settings, checked
 * against the object's schema, and queried in user mode so field- and
 * record-level security always apply.
 */
public with sharing class AdvocacyTimelineController {

    private static final String ACT_OBJECT = 'Act_of_Advocacy__c';
    private static final Integer QUERY_LIMIT = 200;

    public class ActItem {
        @AuraEnabled public Id id;
        @AuraEnabled public String name;
        @AuraEnabled public String actType;
        @AuraEnabled public String status;
        @AuraEnabled public Date actDate;
        @AuraEnabled public Id contactId;
        @AuraEnabled public String contactName;
        @AuraEnabled public Id opportunityId;
        @AuraEnabled public String opportunityName;
        @AuraEnabled public String contentUrl;
        @AuraEnabled public String consent;
        @AuraEnabled public String description;
        @AuraEnabled public Id accountId;
        @AuraEnabled public String accountName;
        @AuraEnabled public String tier;       // Tier__c label
        @AuraEnabled public Integer tierRank;  // position in the Tier__c picklist: 0 = highest priority
    }

    public class FatigueItem {
        @AuraEnabled public Id contactId;
        @AuraEnabled public String contactName;
        @AuraEnabled public Integer askCount;
    }

    public class TimelineResult {
        @AuraEnabled public List<ActItem> items = new List<ActItem>();
        @AuraEnabled public Integer totalCount = 0;
        @AuraEnabled public List<FatigueItem> fatigue = new List<FatigueItem>();
        @AuraEnabled public String consent;
        @AuraEnabled public String relationshipName;
        @AuraEnabled public List<String> warnings = new List<String>();
        @AuraEnabled public Boolean descriptionIsRichText = false;
        @AuraEnabled public String parentObject;   // 'Account' or 'Contact'
        @AuraEnabled public Id parentAccountId;    // the Account itself, or the Contact's Account
        @AuraEnabled public Boolean hasTier = false; // Tier__c exists and is visible, so acts without one say "No tier"
    }

    /**
     * @param recordId         Account or Contact record the component sits on
     * @param typeField        API name of the type field on Act_of_Advocacy__c (optional)
     * @param statusField      API name of the status field (optional)
     * @param dateField        API name of the Date or Date/Time field that orders the timeline (required)
     * @param urlField         API name of the URL field linking to the content (optional)
     * @param actConsentField  API name of the consent field on Act_of_Advocacy__c, e.g. Consent__c (optional)
     * @param descriptionField API name of the description field on Act_of_Advocacy__c, e.g. Description__c (optional)
     * @param consentField     API name of a consent field on Account (optional; on a Contact, its Account is used)
     * @param fatigueMonths    length of the fatigue window in months (0 turns fatigue off)
     * @param fatigueThreshold number of asks of one contact in the window that triggers a warning
     * @param maxItems         most recent acts to show on the timeline
     */
    @AuraEnabled
    public static TimelineResult getTimeline(
        Id recordId,
        String typeField,
        String statusField,
        String dateField,
        String urlField,
        String actConsentField,
        String descriptionField,
        String consentField,
        Integer fatigueMonths,
        Integer fatigueThreshold,
        Integer maxItems
    ) {
        TimelineResult result = new TimelineResult();
        if (recordId == null) {
            return result;
        }

        // Which lookup to filter on depends on the page the component sits on.
        Schema.SObjectType parentType = recordId.getSObjectType();
        String filterField;
        if (parentType == Account.SObjectType) {
            filterField = 'Account__c';
            result.parentObject = 'Account';
            result.parentAccountId = recordId;
        } else if (parentType == Contact.SObjectType) {
            filterField = 'Contact__c';
            result.parentObject = 'Contact';
            result.parentAccountId = contactAccountId(recordId);
        } else {
            throw buildError('The Advocacy Timeline works on Account and Contact pages only.');
        }

        Integer months = fatigueMonths == null ? 6 : Math.max(fatigueMonths, 0);
        Integer threshold = fatigueThreshold == null ? 3 : Math.max(fatigueThreshold, 1);
        Integer limitItems = (maxItems == null || maxItems < 1) ? 5 : Math.min(maxItems, 20);

        // Direct token, not Schema.getGlobalDescribe(), which describes every object in the org and is slow.
        Schema.DescribeSObjectResult actDescribe = Act_of_Advocacy__c.SObjectType.getDescribe();
        if (!actDescribe.isAccessible()) {
            throw buildError('You do not have access to ' + ACT_OBJECT + '.');
        }
        Map<String, Schema.SObjectField> actFields = actDescribe.fields.getMap();

        String dateF = resolveField(actFields, dateField, 'Date field', result.warnings);
        if (dateF == null) {
            throw buildError('Set a valid Date field for the Advocacy Timeline in Lightning App Builder (' +
                (String.isBlank(dateField) ? 'none set' : dateField + ' not found or not visible') + ').');
        }
        Schema.DisplayType dateKind = actFields.get(dateF.toLowerCase()).getDescribe().getType();
        if (dateKind != Schema.DisplayType.DATE && dateKind != Schema.DisplayType.DATETIME) {
            throw buildError(dateF + ' is not a Date or Date/Time field.');
        }
        dateIsDatetime = dateKind == Schema.DisplayType.DATETIME;

        String typeF = resolveField(actFields, typeField, 'Type field', result.warnings);
        String statusF = resolveField(actFields, statusField, 'Status field', result.warnings);
        String urlF = resolveField(actFields, urlField, 'Content link field', result.warnings);
        String actConsentF = resolveField(actFields, actConsentField, 'Act consent field', result.warnings);
        String descF = resolveField(actFields, descriptionField, 'Description field', result.warnings);
        if (descF != null) {
            result.descriptionIsRichText =
                actFields.get(descF.toLowerCase()).getDescribe().isHtmlFormatted();
        }
        Boolean canSeeContact = isReadable(actFields, 'Contact__c');
        Boolean canSeeOpp = isReadable(actFields, 'Opportunity__c');
        Boolean canSeeAccount = isReadable(actFields, 'Account__c');
        // Tier always comes from Tier__c when it exists and is visible; picklist order gives the priority.
        tierOrder = new Map<String, Integer>();
        tierLabels = new Map<String, String>();
        tierF = isReadable(actFields, 'Tier__c') ? 'Tier__c' : null;
        if (tierF != null) {
            Integer i = 0;
            for (Schema.PicklistEntry e : actFields.get('tier__c').getDescribe().getPicklistValues()) {
                if (!e.isActive()) continue;
                tierOrder.put(e.getValue(), i++);
                tierLabels.put(e.getValue(), e.getLabel());
            }
        }
        if (!isReadable(actFields, filterField)) {
            throw buildError('You do not have access to ' + ACT_OBJECT + '.' + filterField + '.');
        }

        List<String> selectFields = new List<String>{ 'Id', 'Name', dateF };
        addIfSet(selectFields, typeF);
        addIfSet(selectFields, statusF);
        addIfSet(selectFields, urlF);
        addIfSet(selectFields, actConsentF);
        addIfSet(selectFields, descF);
        addIfSet(selectFields, tierF);
        result.hasTier = tierF != null;
        if (canSeeContact) {
            selectFields.add('Contact__c');
            selectFields.add('Contact__r.Name');
        }
        if (canSeeOpp) {
            selectFields.add('Opportunity__c');
            selectFields.add('Opportunity__r.Name');
        }
        if (canSeeAccount) {
            selectFields.add('Account__c');
            selectFields.add('Account__r.Name');
        }

        Map<String, Object> binds = new Map<String, Object>{ 'recordId' => recordId };
        String soql = 'SELECT ' + String.join(selectFields, ', ') +
            ' FROM ' + ACT_OBJECT +
            ' WHERE ' + filterField + ' = :recordId' +
            ' ORDER BY ' + dateF + ' DESC NULLS LAST, CreatedDate DESC' +
            ' LIMIT ' + QUERY_LIMIT;
        List<SObject> rows = Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE);

        result.totalCount = Database.countQueryWithBinds(
            'SELECT COUNT() FROM ' + ACT_OBJECT + ' WHERE ' + filterField + ' = :recordId',
            binds,
            AccessLevel.USER_MODE
        );

        // Most recent N acts, returned oldest first so the timeline reads left to right.
        List<ActItem> recent = new List<ActItem>();
        for (Integer i = 0; i < rows.size() && i < limitItems; i++) {
            recent.add(toItem(rows[i], typeF, statusF, dateF, urlF, actConsentF, descF, canSeeContact, canSeeOpp, canSeeAccount));
        }
        for (Integer i = recent.size() - 1; i >= 0; i--) {
            result.items.add(recent[i]);
        }

        if (months > 0 && canSeeContact) {
            result.fatigue = findFatigue(rows, dateF, months, threshold);
        }

        result.consent = result.parentAccountId == null
            ? null
            : readConsent(result.parentAccountId, consentField, result.warnings);
        result.relationshipName = findRelationshipName(parentType, filterField);
        return result;
    }

    private static ActItem toItem(
        SObject row, String typeF, String statusF, String dateF, String urlF, String actConsentF, String descF,
        Boolean canSeeContact, Boolean canSeeOpp, Boolean canSeeAccount
    ) {
        ActItem item = new ActItem();
        item.id = row.Id;
        item.name = (String) row.get('Name');
        item.actType = typeF == null ? null : asText(row.get(typeF));
        item.status = statusF == null ? null : asText(row.get(statusF));
        item.actDate = asDate(row.get(dateF));
        item.contentUrl = urlF == null ? null : asText(row.get(urlF));
        // Checkbox comes back as "true"/"false"; picklists and text as their value.
        item.consent = actConsentF == null ? null : asText(row.get(actConsentF));
        item.description = descF == null ? null : asText(row.get(descF));
        if (tierF != null) {
            String tv = asText(row.get(tierF));
            item.tier = tv == null ? null : (tierLabels.containsKey(tv) ? tierLabels.get(tv) : tv);
            item.tierRank = tv == null ? null : tierOrder.get(tv);
        }
        if (canSeeContact) {
            item.contactId = (Id) row.get('Contact__c');
            SObject c = row.getSObject('Contact__r');
            item.contactName = c == null ? null : (String) c.get('Name');
        }
        if (canSeeOpp) {
            item.opportunityId = (Id) row.get('Opportunity__c');
            SObject o = row.getSObject('Opportunity__r');
            item.opportunityName = o == null ? null : (String) o.get('Name');
        }
        if (canSeeAccount) {
            item.accountId = (Id) row.get('Account__c');
            SObject a = row.getSObject('Account__r');
            item.accountName = a == null ? null : (String) a.get('Name');
        }
        return item;
    }

    private static List<FatigueItem> findFatigue(List<SObject> rows, String dateF, Integer months, Integer threshold) {
        Date today = Date.today();
        Date windowStart = today.addMonths(-months);
        Map<Id, FatigueItem> byContact = new Map<Id, FatigueItem>();
        for (SObject row : rows) {
            Date d = asDate(row.get(dateF));
            Id contactId = (Id) row.get('Contact__c');
            if (d == null || contactId == null || d < windowStart || d > today) {
                continue;
            }
            FatigueItem f = byContact.get(contactId);
            if (f == null) {
                f = new FatigueItem();
                f.contactId = contactId;
                SObject c = row.getSObject('Contact__r');
                f.contactName = c == null ? null : (String) c.get('Name');
                f.askCount = 0;
                byContact.put(contactId, f);
            }
            f.askCount++;
        }
        List<FatigueItem> flagged = new List<FatigueItem>();
        for (FatigueItem f : byContact.values()) {
            if (f.askCount >= threshold) {
                flagged.add(f);
            }
        }
        return flagged;
    }

    private static String readConsent(Id accountId, String consentField, List<String> warnings) {
        if (String.isBlank(consentField)) {
            return null;
        }
        Map<String, Schema.SObjectField> accFields = Schema.SObjectType.Account.fields.getMap();
        String f = resolveField(accFields, consentField, 'Account consent field', warnings);
        if (f == null) {
            return null;
        }
        List<SObject> acc = Database.queryWithBinds(
            'SELECT ' + f + ' FROM Account WHERE Id = :accountId LIMIT 1',
            new Map<String, Object>{ 'accountId' => accountId },
            AccessLevel.USER_MODE
        );
        return acc.isEmpty() ? null : asText(acc[0].get(f));
    }

    /** Child relationship name of the lookup, for the "View all" related list link. */
    private static String findRelationshipName(Schema.SObjectType parentType, String filterField) {
        // Compare tokens rather than describing every child object of the parent.
        Schema.SObjectType actToken = Act_of_Advocacy__c.SObjectType;
        Schema.SObjectField lookup = filterField == 'Contact__c'
            ? Act_of_Advocacy__c.Contact__c
            : Act_of_Advocacy__c.Account__c;
        for (Schema.ChildRelationship rel : parentType.getDescribe().getChildRelationships()) {
            if (rel.getChildSObject() == actToken && rel.getField() == lookup) {
                return rel.getRelationshipName();
            }
        }
        return null;
    }

    private static Id contactAccountId(Id contactId) {
        List<Contact> rows = Database.queryWithBinds(
            'SELECT AccountId FROM Contact WHERE Id = :contactId LIMIT 1',
            new Map<String, Object>{ 'contactId' => contactId },
            AccessLevel.USER_MODE
        );
        return rows.isEmpty() ? null : rows[0].AccountId;
    }

    /** Returns the field's canonical API name, or null (with a warning) if it is missing or not readable. */
    private static String resolveField(
        Map<String, Schema.SObjectField> fieldMap, String apiName, String label, List<String> warnings
    ) {
        if (String.isBlank(apiName)) {
            return null;
        }
        Schema.SObjectField field = fieldMap.get(apiName.trim().toLowerCase());
        if (field == null) {
            warnings.add(label + ' "' + apiName.trim() + '" does not exist.');
            return null;
        }
        Schema.DescribeFieldResult d = field.getDescribe();
        if (!d.isAccessible()) {
            warnings.add(label + ' "' + d.getName() + '" is not visible to you.');
            return null;
        }
        return d.getName();
    }

    private static Boolean isReadable(Map<String, Schema.SObjectField> fieldMap, String apiName) {
        Schema.SObjectField field = fieldMap.get(apiName.toLowerCase());
        return field != null && field.getDescribe().isAccessible();
    }

    private static void addIfSet(List<String> fields, String f) {
        if (f != null && !fields.contains(f)) {
            fields.add(f);
        }
    }

    // Tier__c: field name (null when missing) and picklist order, set once per call.
    private static String tierF;
    private static Map<String, Integer> tierOrder = new Map<String, Integer>();
    private static Map<String, String> tierLabels = new Map<String, String>();

    // Set from the date field's describe, because instanceof cannot reliably tell Date from Datetime.
    private static Boolean dateIsDatetime = false;

    private static Date asDate(Object value) {
        if (value == null) {
            return null;
        }
        return dateIsDatetime ? ((Datetime) value).date() : (Date) value;
    }

    private static String asText(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static AuraHandledException buildError(String message) {
        AuraHandledException e = new AuraHandledException(message);
        e.setMessage(message);
        return e;
    }
}
