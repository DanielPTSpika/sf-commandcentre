@IsTest
private class AdvocacyTimelineControllerTest {

    // Change these to match the field API names in your org if they differ.
    // Fields that don't exist are skipped; the date falls back to CreatedDate.
    private static final String TYPE_FIELD = 'Type__c';
    private static final String STATUS_FIELD = 'Status__c';
    private static final String DATE_FIELD = 'Date__c';
    private static final String URL_FIELD = 'Content_URL__c';
    private static final String CONSENT_FIELD = 'Consent__c';
    private static final String DESCRIPTION_FIELD = 'Description__c';

    private static Map<String, Schema.SObjectField> actFieldMap {
        get {
            if (actFieldMap == null) {
                actFieldMap = Act_of_Advocacy__c.SObjectType.getDescribe().fields.getMap();
            }
            return actFieldMap;
        }
        set;
    }

    private static Boolean hasField(String apiName) {
        return actFieldMap.containsKey(apiName.toLowerCase());
    }

    private static String dateFieldToUse() {
        return hasField(DATE_FIELD) ? DATE_FIELD : 'CreatedDate';
    }

    /** A value the field will accept: first active picklist value, or the given text. */
    private static Object valueFor(String apiName, String text) {
        Schema.DescribeFieldResult d = actFieldMap.get(apiName.toLowerCase()).getDescribe();
        if (d.getType() == Schema.DisplayType.PICKLIST || d.getType() == Schema.DisplayType.MULTIPICKLIST) {
            for (Schema.PicklistEntry e : d.getPicklistValues()) {
                if (e.isActive()) {
                    return e.getValue();
                }
            }
        }
        return text;
    }

    private static SObject newAct(Id accountId, Id contactId, Id oppId, Date actDate) {
        SObject act = Act_of_Advocacy__c.SObjectType.newSObject();
        act.put('Account__c', accountId);
        act.put('Contact__c', contactId);
        act.put('Opportunity__c', oppId);
        if (hasField(TYPE_FIELD)) {
            act.put(TYPE_FIELD, valueFor(TYPE_FIELD, 'Reference call'));
        }
        if (hasField(STATUS_FIELD)) {
            act.put(STATUS_FIELD, valueFor(STATUS_FIELD, 'Published'));
        }
        if (hasField(URL_FIELD)) {
            act.put(URL_FIELD, 'https://example.com/story');
        }
        if (hasField(DESCRIPTION_FIELD)) {
            act.put(DESCRIPTION_FIELD, 'Reference call for the Meridian Bank deal.');
        }
        if (hasField('Tier__c')) {
            act.put('Tier__c', valueFor('Tier__c', 'Tier 1'));
        }
        if (hasField(CONSENT_FIELD)) {
            Schema.DisplayType ct = actFieldMap.get(CONSENT_FIELD.toLowerCase()).getDescribe().getType();
            act.put(CONSENT_FIELD, ct == Schema.DisplayType.BOOLEAN ? (Object) true : valueFor(CONSENT_FIELD, 'Granted'));
        }
        if (hasField(DATE_FIELD)) {
            Schema.DisplayType t = actFieldMap.get(DATE_FIELD.toLowerCase()).getDescribe().getType();
            act.put(DATE_FIELD, t == Schema.DisplayType.DATETIME
                ? (Object) Datetime.newInstance(actDate, Time.newInstance(12, 0, 0, 0))
                : (Object) actDate);
        }
        return act;
    }

    @TestSetup
    static void setup() {
        Account acc = new Account(Name = 'Kestrel Financial (test)');
        insert acc;
        Contact con = new Contact(LastName = 'Shah', FirstName = 'Priya', AccountId = acc.Id);
        insert con;

        String stage;
        for (Schema.PicklistEntry e : Opportunity.StageName.getDescribe().getPicklistValues()) {
            if (e.isActive()) {
                stage = e.getValue();
                break;
            }
        }
        Opportunity opp = new Opportunity(
            Name = 'Kestrel expansion', AccountId = acc.Id, StageName = stage, CloseDate = Date.today().addDays(30)
        );
        insert opp;

        List<Date> dates = new List<Date>{
            Date.today().addMonths(-10),
            Date.today().addMonths(-4),
            Date.today().addMonths(-1),
            Date.today().addDays(-7)
        };
        List<SObject> acts = new List<SObject>();
        for (Date d : dates) {
            acts.add(newAct(acc.Id, con.Id, opp.Id, d));
        }
        insert acts;

        if (!hasField(DATE_FIELD)) {
            for (Integer i = 0; i < acts.size(); i++) {
                Test.setCreatedDate(acts[i].Id, Datetime.newInstance(dates[i], Time.newInstance(12, 0, 0, 0)));
            }
        }
    }

    private static Id accountId() {
        return [SELECT Id FROM Account WHERE Name = 'Kestrel Financial (test)' LIMIT 1].Id;
    }

    @IsTest
    static void returnsActsOldestFirstAndFlagsFatigue() {
        Test.startTest();
        AdvocacyTimelineController.TimelineResult r = AdvocacyTimelineController.getTimeline(
            accountId(), TYPE_FIELD, STATUS_FIELD, dateFieldToUse(), URL_FIELD, CONSENT_FIELD, DESCRIPTION_FIELD, null, 6, 3, 5
        );
        Test.stopTest();

        Assert.areEqual(4, r.items.size(), 'All four acts should be returned');
        Assert.areEqual(4, r.totalCount, 'Total count should match');
        Assert.isTrue(r.items[0].actDate <= r.items[3].actDate, 'Items should be oldest first');
        Assert.areEqual('Priya Shah', r.items[0].contactName, 'Contact name should be returned');
        Assert.areEqual('Kestrel expansion', r.items[0].opportunityName, 'Opportunity name should be returned');
        Assert.areEqual(1, r.fatigue.size(), 'One contact should be flagged');
        Assert.areEqual(3, r.fatigue[0].askCount, 'Three asks fall inside the 6-month window');
        if (hasField('Tier__c')) {
            Assert.isNotNull(r.items[0].tier, 'Tier should be returned');
            Assert.areEqual(0, r.items[0].tierRank, 'First Tier__c value is the highest priority');
        }
        if (hasField(DESCRIPTION_FIELD)) {
            Assert.isNotNull(r.items[0].description, 'Description should be returned');
        }
        if (hasField(CONSENT_FIELD)) {
            Assert.isNotNull(r.items[0].consent, 'Per-act consent should be returned');
        }
    }

    @IsTest
    static void limitsItemsButKeepsTotal() {
        AdvocacyTimelineController.TimelineResult r = AdvocacyTimelineController.getTimeline(
            accountId(), null, null, dateFieldToUse(), null, null, null, null, 0, 3, 2
        );
        Assert.areEqual(2, r.items.size(), 'Only the two most recent acts should be shown');
        Assert.areEqual(4, r.totalCount, 'Total count should still be four');
        Assert.areEqual(0, r.fatigue.size(), 'Fatigue is off when the window is 0 months');
    }

    @IsTest
    static void warnsOnUnknownOptionalField() {
        AdvocacyTimelineController.TimelineResult r = AdvocacyTimelineController.getTimeline(
            accountId(), 'Not_A_Real_Field__c', null, dateFieldToUse(), null, null, null, 'Not_A_Real_Field__c', 6, 3, 5
        );
        Assert.areEqual(2, r.warnings.size(), 'Both unknown fields should produce a warning');
        Assert.areEqual(4, r.items.size(), 'Acts should still load');
    }

    @IsTest
    static void throwsWhenDateFieldIsMissing() {
        try {
            AdvocacyTimelineController.getTimeline(accountId(), null, null, 'Not_A_Real_Field__c', null, null, null, null, 6, 3, 5);
            Assert.fail('Expected an AuraHandledException');
        } catch (AuraHandledException e) {
            Assert.isTrue(e.getMessage().contains('Date field'), 'Message should name the date field setting');
        }
    }

    @IsTest
    static void worksOnContactPage() {
        Contact con = [SELECT Id, AccountId FROM Contact WHERE LastName = 'Shah' LIMIT 1];
        AdvocacyTimelineController.TimelineResult r = AdvocacyTimelineController.getTimeline(
            con.Id, null, null, dateFieldToUse(), null, null, null, null, 6, 3, 5
        );
        Assert.areEqual('Contact', r.parentObject, 'Parent object should be Contact');
        Assert.areEqual(con.AccountId, r.parentAccountId, 'Contact\'s Account should be returned for New');
        Assert.areEqual(4, r.items.size(), 'All four acts belong to this contact');
        Assert.areEqual('Kestrel Financial (test)', r.items[0].accountName, 'Account name should be returned');
        Assert.areEqual(1, r.fatigue.size(), 'This contact should be flagged');
    }

    @IsTest
    static void rejectsOtherObjects() {
        Opportunity opp = [SELECT Id FROM Opportunity LIMIT 1];
        try {
            AdvocacyTimelineController.getTimeline(opp.Id, null, null, dateFieldToUse(), null, null, null, null, 6, 3, 5);
            Assert.fail('Expected an AuraHandledException');
        } catch (AuraHandledException e) {
            Assert.isTrue(e.getMessage().contains('Account and Contact'), 'Message should explain where it works');
        }
    }

    @IsTest
    static void returnsEmptyWithoutAccount() {
        AdvocacyTimelineController.TimelineResult r = AdvocacyTimelineController.getTimeline(
            null, null, null, null, null, null, null, null, null, null, null
        );
        Assert.areEqual(0, r.items.size(), 'No account means no items');
    }
}
