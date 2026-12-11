@IsTest
private class AdvocacyContactFatigueControllerTest {
    private static Map<String, Schema.SObjectField> actFields = Schema.SObjectType.Act_of_Advocacy__c.fields.getMap();

    private static List<String> statuses() {
        List<String> out = new List<String>();
        for (Schema.PicklistEntry e : actFields.get('status__c').getDescribe().getPicklistValues()) {
            if (e.isActive()) out.add(e.getValue());
        }
        if (out.isEmpty()) out.add('Proposed');
        return out;
    }

    private static SObject act(Id accountId, Id contactId, Integer daysAgo, String status) {
        SObject a = Act_of_Advocacy__c.SObjectType.newSObject();
        if (actFields.containsKey('account__c')) a.put('Account__c', accountId);
        a.put('Contact__c', contactId);
        a.put('Status__c', status);
        Date d = Date.today().addDays(-daysAgo);
        Schema.DisplayType t = actFields.get('date__c').getDescribe().getType();
        a.put('Date__c', t == Schema.DisplayType.DATETIME ? (Object) Datetime.newInstance(d, Time.newInstance(12, 0, 0, 0)) : (Object) d);
        if (actFields.containsKey('type__c')) {
            List<Schema.PicklistEntry> types = actFields.get('type__c').getDescribe().getPicklistValues();
            if (!types.isEmpty()) a.put('Type__c', types[0].getValue());
        }
        return a;
    }

    @TestSetup
    static void setup() {
        if (!actFields.containsKey('date__c') || !actFields.containsKey('contact__c')) return;
        Account acc = new Account(Name = 'Kestrel Financial Test');
        insert acc;
        List<Contact> people = new List<Contact>{
            new Contact(FirstName = 'Priya', LastName = 'Shah', Title = 'Automation Lead', AccountId = acc.Id),
            new Contact(FirstName = 'Marcus', LastName = 'Feld', Title = 'CIO', AccountId = acc.Id),
            new Contact(FirstName = 'Aisha', LastName = 'Rahman', Title = 'Head of Intelligent Automation', AccountId = acc.Id),
            new Contact(FirstName = 'Tom', LastName = 'Becker', Title = 'Automation Lead', AccountId = acc.Id),
            new Contact(FirstName = 'Busy', LastName = 'Person', Title = 'CFO', AccountId = acc.Id)
        };
        insert people;
        String open = statuses()[0];
        List<SObject> acts = new List<SObject>{
            // Priya: 3 in the last 6 months (this act is the most recent)
            act(acc.Id, people[0].Id, 5, open),
            act(acc.Id, people[0].Id, 60, open),
            act(acc.Id, people[0].Id, 120, open),
            // Aisha: asked once, 10 months ago
            act(acc.Id, people[2].Id, 300, open),
            // Busy Person: fatigued too
            act(acc.Id, people[4].Id, 10, open),
            act(acc.Id, people[4].Id, 20, open),
            act(acc.Id, people[4].Id, 30, open)
        };
        insert acts;
    }

    private static Id priyaAct() {
        Contact priya = [SELECT Id FROM Contact WHERE LastName = 'Shah' LIMIT 1];
        SObject a = Database.query('SELECT Id FROM Act_of_Advocacy__c WHERE Contact__c = \'' + priya.Id + '\' ORDER BY Date__c DESC LIMIT 1')[0];
        return a.Id;
    }

    @IsTest
    static void flagsAContactOverTheLimitAndSuggestsOthers() {
        if (!actFields.containsKey('date__c') || !actFields.containsKey('contact__c')) return;
        AdvocacyContactFatigueController.Result r = AdvocacyContactFatigueController.getFatigue(priyaAct(), 6, 3, new List<String>());
        Assert.areEqual(3, r.count, 'Three acts in six months');
        Assert.areEqual('over', r.level, 'At or over the limit of 3');
        Assert.areEqual(3, r.history.size(), 'The counted acts are listed');
        Boolean thisListed = false;
        for (AdvocacyContactFatigueController.HistoryItem h : r.history) if (h.isThis) thisListed = true;
        Assert.isTrue(thisListed, 'This act is marked');

        List<String> names = new List<String>();
        for (AdvocacyContactFatigueController.Candidate c : r.suggestions) names.add(c.name);
        // Marcus (never asked, CIO) before Tom (never asked, not senior) before Aisha (asked before)
        Assert.areEqual(new List<String>{ 'Marcus Feld', 'Tom Becker', 'Aisha Rahman' }, names, 'Ranked suggestions');
        Assert.isTrue(r.suggestions[0].best, 'Top one is the best match');
        Assert.areEqual('Not asked before', r.suggestions[0].reasons[0].label);
        Assert.areEqual('C-level', r.suggestions[0].reasons[1].label);
        Assert.areEqual('Not asked in 6 months', r.suggestions[2].reasons[0].label, 'Aisha was asked 10 months ago');

        Boolean busyListed = false;
        for (AdvocacyContactFatigueController.Candidate c : r.others) {
            if (c.name == 'Busy Person') {
                busyListed = true;
                Assert.isTrue(c.fatigued, 'Fatigued contacts are flagged in the full list');
            }
        }
        Assert.isTrue(busyListed, 'Everyone else at the account is in the full list');
        for (AdvocacyContactFatigueController.Candidate c : r.suggestions) Assert.areNotEqual('Busy Person', c.name, 'Fatigued contacts are not suggested');
    }

    @IsTest
    static void cancelledActsDoNotCountAndNearIsOneBelow() {
        if (!actFields.containsKey('date__c') || !actFields.containsKey('contact__c')) return;
        List<String> s = statuses();
        if (s.size() < 2) return;
        Contact priya = [SELECT Id FROM Contact WHERE LastName = 'Shah' LIMIT 1];
        SObject oldest = Database.query('SELECT Id FROM Act_of_Advocacy__c WHERE Contact__c = \'' + priya.Id + '\' ORDER BY Date__c ASC LIMIT 1')[0];
        oldest.put('Status__c', s[1]);
        update oldest;
        AdvocacyContactFatigueController.Result r = AdvocacyContactFatigueController.getFatigue(priyaAct(), 6, 3, new List<String>{ s[1] });
        Assert.areEqual(2, r.count, 'The excluded (cancelled) act is not counted');
        Assert.areEqual('near', r.level, 'One below the limit');
    }

    @IsTest
    static void noContactMeansNothingToShow() {
        if (!actFields.containsKey('date__c') || !actFields.containsKey('contact__c')) return;
        if (!actFields.get('contact__c').getDescribe().isNillable()) return;
        Id actId = priyaAct();
        SObject a = Act_of_Advocacy__c.SObjectType.newSObject(actId);
        a.put('Contact__c', null);
        update a;
        AdvocacyContactFatigueController.Result r = AdvocacyContactFatigueController.getFatigue(actId, null, null, null);
        Assert.areEqual('none', r.level, 'No contact, no fatigue');
        Assert.areEqual(6, r.months, 'Defaults to 6 months');
        Assert.areEqual(3, r.threshold, 'Defaults to 3 acts');
    }
}
