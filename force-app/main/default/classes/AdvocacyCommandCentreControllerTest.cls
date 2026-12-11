@IsTest
private class AdvocacyCommandCentreControllerTest {

    private static Map<String, Schema.SObjectField> actFields = Act_of_Advocacy__c.SObjectType.getDescribe().fields.getMap();
    private static Map<String, Schema.SObjectField> accFields = Schema.SObjectType.Account.fields.getMap();

    private static Boolean hasAct(String f) {
        return actFields.containsKey(f.toLowerCase());
    }

    private static Boolean hasAcc(String f) {
        return accFields.containsKey(f.toLowerCase());
    }

    private static List<String> statuses() {
        List<String> out = new List<String>();
        for (Schema.PicklistEntry e : Act_of_Advocacy__c.Status__c.getDescribe().getPicklistValues()) {
            if (e.isActive()) out.add(e.getValue());
        }
        return out;
    }

    /** First active value of a picklist field, or the given text for other field types. */
    private static Object valueFor(Map<String, Schema.SObjectField> fm, String field, Object fallback) {
        Schema.DescribeFieldResult d = fm.get(field.toLowerCase()).getDescribe();
        if (d.getType() == Schema.DisplayType.PICKLIST) {
            for (Schema.PicklistEntry e : d.getPicklistValues()) {
                if (e.isActive()) return e.getValue();
            }
        }
        return fallback;
    }

    private static String configJson() {
        List<String> s = statuses();
        Map<String, Object> c = new Map<String, Object>{
            'greenStatuses' => s.size() > 1 ? s[1] : s[0],
            'orangeStatuses' => '',
            'redStatuses' => 'Not a real status',
            'storyTypes' => 'Case study',
            'fatigueMonths' => 6,
            'fatigueThreshold' => 2,
            'heroIndustries' => 'Healthcare, Public Sector',
            'coveredThreshold' => 2,
            'consentField' => 'Consent__c',
            'urlField' => 'Content_URL__c',
            'sourceField' => 'Source__c',
            'signalDays' => 30,
            'newActDays' => 7,
            'fiscalYearStartMonth' => 2,
            'fiscalYearName' => 'end'
        };
        return JSON.serialize(c);
    }

    @TestSetup
    static void setup() {
        List<Account> accounts = new List<Account>();
        for (Integer i = 0; i < 2; i++) {
            Account a = new Account(Name = 'CC Test ' + i);
            if (hasAcc('Industry')) a.put('Industry', valueFor(accFields, 'Industry', 'Banking'));
            if (hasAcc('GEO__c')) a.put('GEO__c', valueFor(accFields, 'GEO__c', 'EMEA'));
            if (hasAcc('iARR__c')) a.put('iARR__c', 100000);
            if (hasAcc('Billed_iARR__c')) a.put('Billed_iARR__c', 80000);
            accounts.add(a);
        }
        insert accounts;

        Contact con = new Contact(LastName = 'Shah', FirstName = 'Priya', AccountId = accounts[0].Id);
        insert con;

        // Closed-won opportunity on the second account, which has no act: should be a signal.
        String wonStage;
        for (OpportunityStage st : [SELECT ApiName FROM OpportunityStage WHERE IsWon = true AND IsActive = true LIMIT 1]) {
            wonStage = st.ApiName;
        }
        if (wonStage != null) {
            insert new Opportunity(Name = 'CC Won', AccountId = accounts[1].Id, StageName = wonStage, CloseDate = Date.today().addDays(-3));
        }

        List<String> s = statuses();
        List<SObject> acts = new List<SObject>();
        for (Integer i = 0; i < 3; i++) {
            SObject act = Act_of_Advocacy__c.SObjectType.newSObject();
            act.put('Account__c', accounts[0].Id);
            act.put('Status__c', i == 0 && s.size() > 1 ? s[1] : s[0]);
            if (hasAct('Contact__c')) act.put('Contact__c', con.Id);
            if (hasAct('Date__c')) {
                Schema.DisplayType t = actFields.get('date__c').getDescribe().getType();
                Date d = Date.today().addDays(-10 * (i + 1));
                act.put('Date__c', t == Schema.DisplayType.DATETIME ? (Object) Datetime.newInstance(d, Time.newInstance(12, 0, 0, 0)) : (Object) d);
            }
            if (hasAct('Type__c')) act.put('Type__c', valueFor(actFields, 'Type__c', 'Case study'));
            if (hasAct('Tier__c')) act.put('Tier__c', valueFor(actFields, 'Tier__c', 'Tier 1'));
            if (hasAct('Submitter__c') && actFields.get('submitter__c').getDescribe().getType() == Schema.DisplayType.REFERENCE) {
                List<Schema.SObjectType> to = actFields.get('submitter__c').getDescribe().getReferenceTo();
                if (!to.isEmpty() && to[0] == User.SObjectType) act.put('Submitter__c', UserInfo.getUserId());
                if (!to.isEmpty() && to[0] == Contact.SObjectType) act.put('Submitter__c', con.Id);
            }
            acts.add(act);
        }
        insert acts;
    }

    @IsTest
    static void returnsTheWholeDashboard() {
        Test.startTest();
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        Test.stopTest();

        Assert.areEqual(3, r.matchingActs, 'All three acts match');
        Assert.areEqual(3, r.acts.size(), 'All three acts listed');
        Assert.areEqual(statuses().size(), r.byStatus.size(), 'Every status appears in the Status lens');
        Assert.isFalse(r.byMonth.isEmpty(), 'Timeline lens has months');
        Assert.isNotNull(r.kpis.thisQuarterStart, 'Quarter start is worked out');
        Assert.areEqual(UserInfo.getUserId(), r.currentUserId, 'Current user returned');
        if (hasAct('Date__c') && hasAct('Contact__c')) {
            Assert.areEqual(1, r.kpis.activeAdvocates, 'One contact with acts in the last 12 months');
        }
        if (hasAcc('iARR__c') && hasAct('Date__c')) {
            Assert.areEqual(100000, r.kpis.influencedIarr, 'iARR counted once per account, not once per act');
        }
        Boolean hasClosedWon = false;
        for (AdvocacyCommandCentreController.SignalItem s : r.signals) {
            if (s.kind == 'closedWon') hasClosedWon = true;
        }
        Assert.isTrue(hasClosedWon || [SELECT COUNT() FROM Opportunity WHERE Name = 'CC Won'] == 0, 'Closed-won opp on an account with no act is a signal');
    }

    @IsTest
    static void buildsTheCoverageMatrixWithHeroIndustriesFirst() {
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        if (!hasAct('Type__c') || !hasAcc('Industry')) {
            Assert.isFalse(r.coverage.available, 'Coverage needs Type__c and Industry');
            return;
        }
        Assert.isTrue(r.coverage.available, 'Coverage is available');
        Assert.isFalse(r.coverage.columns.isEmpty(), 'One column per type');
        Assert.isTrue(r.coverage.rows.size() >= 2, 'Hero industries are always rows');
        Assert.isTrue(r.coverage.rows[0].isHero, 'Hero industries come first');
        for (AdvocacyCommandCentreController.CoverageRow row : r.coverage.rows) {
            Assert.areEqual(r.coverage.columns.size(), row.cells.size(), 'A cell for every type');
            for (AdvocacyCommandCentreController.CoverageCell c : row.cells) {
                Assert.isTrue(new Set<String>{ 'covered', 'thin', 'gap' }.contains(c.level), 'Every cell has a level');
            }
        }
    }

    @IsTest
    static void readsColoursAndStoryTypesFromThePicklists() {
        // No colour or story settings: everything comes from Status__c and Type__c.
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), JSON.serialize(new Map<String, Object>()));
        Assert.areEqual(statuses().size(), r.statusColours.size(), 'Every Status__c value gets a colour');
        for (String v : r.statusColours.keySet()) {
            String lv = v.toLowerCase();
            if (lv.contains('cancel')) Assert.areEqual('red', r.statusColours.get(v), v + ' should be red');
            else if (lv.contains('publish')) Assert.areEqual('green', r.statusColours.get(v), v + ' should be green');
        }
        if (hasAct('Type__c')) {
            for (String t : r.storyTypes) {
                Assert.isTrue(r.options.types.size() > 0, 'Type options come from Type__c');
            }
        }
    }

    @IsTest
    static void tierLensAndFilter() {
        if (!hasAct('Tier__c')) return;
        Object t = valueFor(actFields, 'Tier__c', 'Tier 1');
        AdvocacyCommandCentreController.Result everything = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        Assert.isTrue(everything.available.tier, 'Tier is available');
        Assert.isFalse(everything.byTier.isEmpty(), 'Tier lens has groups');
        Assert.areEqual(String.valueOf(t), everything.byTier[0].key, 'Tiers are in picklist order');
        Assert.areEqual(3, everything.byTier[0].count, 'All test acts are in the first tier');
        AdvocacyCommandCentreController.Result filtered = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'tier' => t }), configJson());
        Assert.areEqual(3, filtered.matchingActs, 'Tier filter keeps the matching acts');
        Assert.isNotNull(filtered.acts[0].tier, 'Tier shown on each act');
    }

    @IsTest
    static void timelineShowsFutureActsAndCanUseCreatedDate() {
        AdvocacyCommandCentreController.Result byCreated = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'timelineBasis' => 'created' }), configJson());
        Assert.areEqual('created', byCreated.timelineBasis, 'Basis echoed back');
        Integer createdTotal = 0;
        for (AdvocacyCommandCentreController.LensGroup g : byCreated.byMonth) createdTotal += g.count;
        Assert.areEqual(3, createdTotal, 'All acts were created recently, so all are on the created-date timeline');

        if (!hasAct('Date__c')) return;
        // Move one act into the future: it shows on the Timeline as planned, but not in the last-12-months lists.
        SObject act = [SELECT Id FROM Act_of_Advocacy__c LIMIT 1];
        Date ahead = Date.today().addMonths(2);
        Schema.DisplayType t = actFields.get('date__c').getDescribe().getType();
        act.put('Date__c', t == Schema.DisplayType.DATETIME ? (Object) Datetime.newInstance(ahead, Time.newInstance(12, 0, 0, 0)) : (Object) ahead);
        update act;

        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'LAST_12_MONTHS' }), configJson());
        Integer futureCount = 0;
        for (AdvocacyCommandCentreController.LensGroup g : r.byMonth) futureCount += g.future;
        Assert.areEqual(1, futureCount, 'The future act is on the Timeline, marked as future');
        Assert.areEqual(2, r.matchingActs, 'Lists and lenses still follow the period');

        // Clicking a month filters the page, but the Timeline keeps every month.
        String monthKey = String.valueOf(ahead.year()) + '-' + String.valueOf(ahead.month()).leftPad(2, '0');
        AdvocacyCommandCentreController.Result oneMonth = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'month' => monthKey }), configJson());
        Assert.areEqual(1, oneMonth.matchingActs, 'Month filter narrows the list');
        Assert.isTrue(oneMonth.byMonth.size() > 1, 'Timeline still shows the other months');
    }

    @IsTest
    static void timelineStacksByStatusAndGroupBy() {
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        Assert.areEqual('status', r.timelineGroup, 'Grouped by status by default');
        Assert.isFalse(r.timelineSeries.isEmpty(), 'Status series are listed');
        Integer segTotal = 0;
        Integer monthTotal = 0;
        for (AdvocacyCommandCentreController.LensGroup m : r.byMonth) {
            monthTotal += m.count;
            for (AdvocacyCommandCentreController.LensGroup seg : m.children) segTotal += seg.count;
        }
        Assert.areEqual(monthTotal, segTotal, 'Every act sits in exactly one status segment');
        if (hasAct('Date__c')) {
            // Test acts are dated in the past and not all published: some are "slipped".
            Boolean hasSlipped = false;
            for (AdvocacyCommandCentreController.Option o : r.timelineSeries) if (o.value == 'slipped') hasSlipped = true;
            Assert.isTrue(hasSlipped, 'Past-dated open acts are shown as slipped');
        }
        Assert.isTrue(r.fyStartMonth >= 1 && r.fyStartMonth <= 12, 'Fiscal year start month returned');

        AdvocacyCommandCentreController.Result byTier = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'timelineGroup' => 'tier' }), configJson());
        Assert.areEqual('tier', byTier.timelineGroup, 'Group by tier honoured');
    }

    @IsTest
    static void timelineShowsTargetsKeyDatesAndWorkload() {
        Date thisMonth = Date.today().toStartOfMonth();
        insert new Advocacy_Target__c(Name = 'Dec target', Month__c = thisMonth, Target__c = 12);
        insert new Advocacy_Key_Date__c(Name = 'FUSION London', Date__c = Date.today(), Category__c = 'FUSION / Event',
            Description__c = 'Customer keynote and two breakout sessions.', Icon__c = 'utility:favorite');

        // An open act dated next month, for the workload grid.
        if (hasAct('Date__c')) {
            SObject act = [SELECT Id FROM Act_of_Advocacy__c LIMIT 1];
            List<String> s = statuses();
            act.put('Status__c', s[0]);
            Date nextMonth = thisMonth.addMonths(1).addDays(4);
            Schema.DisplayType t = actFields.get('date__c').getDescribe().getType();
            act.put('Date__c', t == Schema.DisplayType.DATETIME ? (Object) Datetime.newInstance(nextMonth, Time.newInstance(12, 0, 0, 0)) : (Object) nextMonth);
            update act;
        }

        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'timelineBasis' => 'created' }), configJson());
        Assert.isTrue(r.targetsApply, 'No filters, so targets apply');
        Assert.isTrue(r.hasTargets, 'The target was read');
        Integer target;
        for (AdvocacyCommandCentreController.LensGroup m : r.byMonth) if (m.target != null) target = m.target;
        Assert.areEqual(12, target, 'Target attached to its month');
        Assert.areEqual(1, r.keyDates.size(), 'The key date is a pin');
        Assert.areEqual('event', r.keyDates[0].category, 'FUSION is an event pin');
        Assert.areEqual('Customer keynote and two breakout sessions.', r.keyDates[0].description, 'Description shown on hover');
        Assert.areEqual('utility:favorite', r.keyDates[0].icon, 'Per-record icon override');

        if (hasAct('Date__c') && actFields.containsKey('ownerid')) {
            Assert.areEqual(6, r.workload.months.size(), 'Six months of workload');
            Assert.isFalse(r.workload.rows.isEmpty(), 'The open act appears in the workload');
            Assert.areEqual(1, r.workload.rows[0].cells[1], 'Counted in next month');
        }

        AdvocacyCommandCentreController.Result filtered = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'status' => statuses()[0] }), configJson());
        Assert.isFalse(filtered.targetsApply, 'A filter hides the programme-wide target');
    }

    @IsTest
    static void usesTheFebruaryFiscalYearSetting() {
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'THIS_QUARTER' }), configJson());
        Assert.areEqual(2, r.fyStartMonth, 'Fiscal year starts in February');
        Assert.isFalse(r.fyNamedByStartYear, 'Named by the year it ends');
        // Fiscal quarters start in Feb, May, Aug and Nov
        Integer m = r.kpis.thisQuarterStart.month();
        Assert.isTrue(m == 2 || m == 5 || m == 8 || m == 11, 'Quarter starts on a Feb/May/Aug/Nov boundary, got ' + m);
        Assert.areEqual(1, r.kpis.thisQuarterStart.day(), 'Quarter starts on the 1st');
    }

    @IsTest
    static void measuresDaysToPublish() {
        if (!hasAct('Date_Published__c')) return;
        SObject act = [SELECT Id FROM Act_of_Advocacy__c LIMIT 1];
        Schema.DisplayType t = actFields.get('date_published__c').getDescribe().getType();
        Date pub = Date.today().addDays(10);
        act.put('Date_Published__c', t == Schema.DisplayType.DATETIME ? (Object) Datetime.newInstance(pub, Time.newInstance(12, 0, 0, 0)) : (Object) pub);
        update act;
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        Assert.areEqual(1, r.publishedMeasured, 'One act has a publish date');
        Assert.areEqual(10, r.avgDaysToPublish, 'Created today, published in 10 days');
    }

    @IsTest
    static void filtersByType() {
        if (!hasAct('Type__c')) return;
        Object t = valueFor(actFields, 'Type__c', 'Case study');
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'actType' => t }), configJson());
        Assert.areEqual(3, r.matchingActs, 'All test acts have this type');
        for (AdvocacyCommandCentreController.ActRow row : r.acts) {
            Assert.areEqual(String.valueOf(t), row.actType, 'Only the chosen type is listed');
        }
    }

    @IsTest
    static void filtersByQueueIncludingUndatedRequests() {
        if (!actFields.containsKey('ownerid')) return; // master-detail child: no owner

        // Queues and memberships are setup objects: create them as a separate user context.
        Group queue;
        System.runAs(new User(Id = UserInfo.getUserId())) {
            queue = new Group(Name = 'Advocacy Intake Test', Type = 'Queue');
            insert queue;
            insert new QueueSobject(QueueId = queue.Id, SobjectType = 'Act_of_Advocacy__c');
            insert new GroupMember(GroupId = queue.Id, UserOrGroupId = UserInfo.getUserId());
        }

        SObject act = [SELECT Id FROM Act_of_Advocacy__c LIMIT 1];
        act.put('OwnerId', queue.Id);
        update act;
        // A new request often has no date yet; it must still show in the default period.
        Boolean undated = false;
        if (hasAct('Date__c') && actFields.get('date__c').getDescribe().isNillable()) {
            act.put('Date__c', null);
            update act;
            undated = true;
        }

        Test.startTest();
        AdvocacyCommandCentreController.Result byId = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'ownerId' => String.valueOf(queue.Id) }), configJson());
        AdvocacyCommandCentreController.Result anyQueue = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'ownerId' => 'queues' }), configJson());
        AdvocacyCommandCentreController.Result mine = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'ownerId' => 'myqueues' }), configJson());
        Test.stopTest();

        for (AdvocacyCommandCentreController.Result r : new List<AdvocacyCommandCentreController.Result>{ byId, anyQueue, mine }) {
            Assert.areEqual(1, r.matchingActs, 'The queue-owned act is found' + (undated ? ' even without a date' : ''));
            Assert.isTrue(r.acts[0].ownerIsQueue, 'It is shown as queue-owned');
        }
        Boolean listed = false;
        for (AdvocacyCommandCentreController.LensGroup g : byId.byOwner) {
            if (g.key == String.valueOf(queue.Id) && g.isQueue) listed = true;
        }
        Assert.isTrue(listed, 'The queue appears in the Owner / Queue lens');
        Assert.isTrue(AdvocacyCommandCentreController.myQueueIds().contains(queue.Id), 'My queues includes the new queue');
    }

    private static Group makeQueue() {
        Group queue;
        System.runAs(new User(Id = UserInfo.getUserId())) {
            queue = new Group(Name = 'Advocacy Team Test', Type = 'Queue');
            insert queue;
            insert new QueueSobject(QueueId = queue.Id, SobjectType = 'Act_of_Advocacy__c');
        }
        return queue;
    }

    private static void setActDate(SObject act, Date d) {
        Schema.DisplayType t = actFields.get('date__c').getDescribe().getType();
        act.put('Date__c', t == Schema.DisplayType.DATETIME ? (Object) Datetime.newInstance(d, Time.newInstance(12, 0, 0, 0)) : (Object) d);
    }

    private static AdvocacyCommandCentreController.ActionItem findAction(AdvocacyCommandCentreController.Result r, Id recordId, String kind) {
        for (AdvocacyCommandCentreController.ActionItem a : r.actions) {
            if (a.recordId == recordId && a.kind == kind) return a;
        }
        return null;
    }

    @IsTest
    static void queuedActPlannedFarAheadIsASuggestionNotAWarning() {
        if (!actFields.containsKey('ownerid') || !hasAct('Date__c')) return;
        Group queue = makeQueue();
        SObject act = [SELECT Id FROM Act_of_Advocacy__c LIMIT 1];
        act.put('OwnerId', queue.Id);
        act.put('Status__c', statuses()[0]);
        setActDate(act, Date.today().addDays(40));
        update act;

        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        Assert.isNull(findAction(r, act.Id, 'queue'), 'A future act in a queue is not a warning');
        AdvocacyCommandCentreController.ActionItem plan = findAction(r, act.Id, 'planOwner');
        Assert.isNotNull(plan, 'It is a plan-an-owner suggestion');
        Assert.isTrue(plan.isSuggestion, 'Shown under Suggestions');
        Assert.isTrue(plan.detail.contains(Date.today().addDays(26).format()), 'Assign-by date is 14 days before the act date: ' + plan.detail);
        // No owner history in tests, so the queue time counts from when the act was created.
        Assert.isTrue(plan.title.startsWith('Plan an owner'), plan.title);
    }

    @IsTest
    static void queuedActDueSoonIsAWarning() {
        if (!actFields.containsKey('ownerid') || !hasAct('Date__c')) return;
        Group queue = makeQueue();
        SObject act = [SELECT Id FROM Act_of_Advocacy__c LIMIT 1];
        act.put('OwnerId', queue.Id);
        act.put('Status__c', statuses()[0]);
        setActDate(act, Date.today().addDays(5));
        update act;

        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        AdvocacyCommandCentreController.ActionItem w = findAction(r, act.Id, 'queue');
        Assert.isNotNull(w, 'Due in 5 days: a warning');
        Assert.isFalse(w.isSuggestion, 'Shown under Warnings');
        Assert.isTrue(w.detail.contains('In the queue for 0 days'), w.detail);
        Assert.isTrue(w.detail.contains('in 5 days'), w.detail);
        Assert.areEqual('Open', w.secondaryLabel, 'Has an Open button too');
    }

    @IsTest
    static void suggestsATierForUntieredActs() {
        if (!hasAct('Tier__c') || !actFields.get('tier__c').getDescribe().isNillable()) return;
        SObject act = [SELECT Id, Account__c, Contact__c FROM Act_of_Advocacy__c LIMIT 1];
        act.put('Tier__c', null);
        act.put('Status__c', statuses()[0]);
        update act;

        Account acc = [SELECT Id FROM Account WHERE Id = :(Id) act.get('Account__c')];
        String industry;
        if (hasAcc('Industry')) {
            industry = (String) [SELECT Industry FROM Account WHERE Id = :acc.Id].Industry;
        }
        if (hasAcc('iARR__c')) {
            acc.put('iARR__c', 2000000);
            update acc;
        }
        if (act.get('Contact__c') != null) {
            update new Contact(Id = (Id) act.get('Contact__c'), Title = 'VP, Intelligent Automation');
        }

        Map<String, Object> cfg = (Map<String, Object>) JSON.deserializeUntyped(configJson());
        if (industry != null) cfg.put('heroIndustries', industry);
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), JSON.serialize(cfg));

        AdvocacyCommandCentreController.ActionItem t = findAction(r, act.Id, 'tier');
        Assert.isNotNull(t, 'An untiered open act gets a Tier suggestion');
        Assert.areEqual('setTier', t.actionType, 'One-click Set Tier');
        Assert.isFalse(t.reasons.isEmpty(), 'Reasons are listed');
        Integer expected = (industry != null ? 2 : 0) + (act.get('Contact__c') != null ? 2 : 0) + (hasAcc('iARR__c') ? 3 : 0);
        Assert.areEqual(expected, t.score, 'Hero 2 + VP 2 + iARR over $1M 3');
        Schema.DescribeFieldResult tier = actFields.get('tier__c').getDescribe();
        if (tier.getType() == Schema.DisplayType.PICKLIST && expected >= 6) {
            Assert.areEqual(tier.getPicklistValues()[0].getValue(), t.setValue, 'High score: the first (highest) Tier');
        }
    }

    @IsTest
    static void readsSeniorityFromTitles() {
        Assert.areEqual(3, AdvocacyCommandCentreController.titleLevel('Chief Information Officer'));
        Assert.areEqual(3, AdvocacyCommandCentreController.titleLevel('CFO'));
        Assert.areEqual(3, AdvocacyCommandCentreController.titleLevel('President & CEO'));
        Assert.areEqual(2, AdvocacyCommandCentreController.titleLevel('Vice President, Finance'));
        Assert.areEqual(2, AdvocacyCommandCentreController.titleLevel('SVP Operations'));
        Assert.areEqual(2, AdvocacyCommandCentreController.titleLevel('Head of Automation'));
        Assert.areEqual(1, AdvocacyCommandCentreController.titleLevel('Director, IT Operations'));
        Assert.areEqual(3, AdvocacyCommandCentreController.titleLevel('Managing Director'));
        Assert.areEqual(0, AdvocacyCommandCentreController.titleLevel('Automation Lead'));
        Assert.areEqual(0, AdvocacyCommandCentreController.titleLevel(null));
    }

    @IsTest
    static void filtersByStatus() {
        String firstStatus = statuses()[0];
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'status' => firstStatus }), configJson());
        for (AdvocacyCommandCentreController.ActRow row : r.acts) {
            Assert.areEqual(firstStatus, row.status, 'Only the chosen status is listed');
        }
    }

    @IsTest
    static void ignoresABadOwnerIdAndBlankInput() {
        AdvocacyCommandCentreController.Result r = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'ownerId' => 'not-an-id' }), null);
        Assert.areEqual(3, r.matchingActs, 'A bad owner id is ignored');
        r = AdvocacyCommandCentreController.getCommandCentre(null, null);
        Assert.isNotNull(r.kpis, 'Works with no filters at all');
    }

    @IsTest
    static void monthAndQuickFiltersNarrowTheList() {
        AdvocacyCommandCentreController.Result everything = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL' }), configJson());
        String monthKey = everything.byMonth[0].key;
        AdvocacyCommandCentreController.Result oneMonth = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'month' => monthKey }), configJson());
        Assert.areEqual(everything.byMonth[0].count, oneMonth.matchingActs, 'Month filter matches the lens count');
        AdvocacyCommandCentreController.Result openOnly = AdvocacyCommandCentreController.getCommandCentre(
            JSON.serialize(new Map<String, Object>{ 'period' => 'ALL', 'quick' => 'open' }), configJson());
        Assert.areEqual(everything.kpis.openActs, openOnly.matchingActs, 'Open filter matches the open total');
    }
}
