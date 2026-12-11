/**
 * Server side of the advocacyCommandCentre Lightning Web Component (Home page).
 *
 * One call returns everything the Command Centre shows for the current filters:
 * headline metrics, the lenses (Submitter, Owner/Queue, Timeline, Status, Geo & Industry,
 * Coverage = Industry x Type whitespace, plus Source when Source__c exists), "Needs action & suggestions", incoming signals,
 * a list of matching acts, and the values for the filter menus.
 *
 * Every field beyond Act_of_Advocacy__c.Status__c and Account__c is checked against the schema first.
 * A field that is missing or hidden from the user is skipped and reported in `warnings`,
 * so the page still loads. All queries run in user mode (sharing and field security apply).
 *
 * Money: Account.iARR__c and Account.Billed_iARR__c are summed once per account in each group,
 * so an account with five acts is not counted five times.
 */
public with sharing class AdvocacyCommandCentreController {

    private static final String OBJ = 'Act_of_Advocacy__c';
    private static final Integer ROW_LIMIT = 10000;
    private static final Integer LIST_LIMIT = 50;
    private static final Integer CHASE_DAYS = 14;
    // Queue: acts dated within this many days (or past) are warnings; further out they are "plan an owner" suggestions.
    private static final Integer QUEUE_WARN_DAYS = 14;
    // Undated acts become a warning after this long in a queue.
    private static final Integer QUEUE_AGE_DAYS = 14;
    // Tier scoring: hero industry 2 + contact level 3 + iARR 3.
    private static final Integer TIER_MAX_SCORE = 8;
    private static final Integer TIER1_MIN = 6;
    private static final Integer TIER2_MIN = 3;
    private static final Pattern VP_LEVEL = Pattern.compile('(?i).*\\b(vp|svp|evp|avp|vice[ -]president|head of|general manager)\\b.*');
    private static final Pattern C_LEVEL = Pattern.compile('(?i).*\\b(chief|ceo|cfo|cio|cto|coo|cdo|cmo|ciso|cro|cpo|cxo|founder|co-founder|managing director|president)\\b.*');
    private static final Pattern DIRECTOR_LEVEL = Pattern.compile('(?i).*\\bdirector\\b.*');
    private static final Integer QUEUE_DAYS = 3;
    @TestVisible private static final String NONE = '__none__';
    private static final String TYPE_FIELD = 'Type__c';
    private static final Integer COVERAGE_OTHER_ROWS = 10;

    // ------------------------------------------------------------ input

    public class Filters {
        public String period;        // THIS_QUARTER, LAST_QUARTER, THIS_FY, LAST_12_MONTHS, NEXT_90, ALL
        public String geo;
        public String industry;
        public String ownerId;       // an Id, or 'me', 'myqueues' (queues I belong to), 'queues' (any queue)
        public String submitterId;
        public String status;
        public String statusReason;
        public String source;
        public String month;         // 'YYYY-MM'
        public String quick;         // 'stories', 'open', 'qtd'
        public String actType;       // Type__c value
        public String tier;          // Tier__c value
        public String timelineBasis; // 'act' (Date__c, default) or 'created' (Created Date)
        public String timelineGroup; // 'status' (default), 'tier', 'type', 'industry', 'geo'
    }

    public class Config {
        public String greenStatuses;
        public String orangeStatuses;
        public String redStatuses;
        public String storyTypes;
        public Integer fatigueMonths;
        public Integer fatigueThreshold;
        public String heroIndustries;   // comma-separated; always shown as Coverage rows
        public Integer coveredThreshold; // published acts needed for "Covered"
        public String consentField;
        public String urlField;
        public String sourceField;
        public Integer signalDays;
        public Integer newActDays;
        public String campaignTypes;    // optional: Campaign Type values to show as event pins
        public Integer fiscalYearStartMonth; // 1-12; blank or 0 = the org's fiscal year setting
        public String fiscalYearName;   // 'end' (FY27 = Feb 2026-Jan 2027) or 'start'
        public Decimal tierIarrHigh;    // iARR for +3 Tier points (default 1,000,000)
        public Decimal tierIarrMid;     // +2 (default 250,000)
        public Decimal tierIarrLow;     // +1 (default 50,000)
    }

    // ------------------------------------------------------------ output

    public class LensGroup {
        @AuraEnabled public String key;
        @AuraEnabled public String label;
        @AuraEnabled public Integer count = 0;
        @AuraEnabled public Integer accountCount = 0;
        @AuraEnabled public Decimal iarr = 0;
        @AuraEnabled public Decimal billedIarr = 0;
        @AuraEnabled public Integer published = 0;
        @AuraEnabled public Integer open = 0;
        @AuraEnabled public Integer future = 0;   // acts dated after today (Timeline)
        @AuraEnabled public Integer target;       // Advocacy Target for the month (Timeline)
        @AuraEnabled public Decimal avgDaysToPublish; // created -> Date_Published__c, acts published that month
        @AuraEnabled public Integer publishedThisMonth = 0;
        @AuraEnabled public Boolean isQueue = false;
        @AuraEnabled public List<LensGroup> children = new List<LensGroup>();
        public Set<Id> accountIds = new Set<Id>();
        public Map<String, LensGroup> childMap = new Map<String, LensGroup>();
    }

    public class Kpis {
        @AuraEnabled public Integer activeAdvocates = 0;
        @AuraEnabled public Integer storiesInProduction = 0;
        @AuraEnabled public Integer storiesDueThisMonth = 0;
        @AuraEnabled public Integer actsThisQuarter = 0;
        @AuraEnabled public Integer actsLastQuarter = 0;
        @AuraEnabled public Integer openActs = 0;
        @AuraEnabled public Integer openPastDate = 0;
        @AuraEnabled public Integer fatiguedContacts = 0;
        @AuraEnabled public Integer influencedAccounts = 0;
        @AuraEnabled public Decimal influencedIarr = 0;
        @AuraEnabled public Decimal influencedBilledIarr = 0;
        @AuraEnabled public Date thisQuarterStart;
    }

    public class ActionItem {
        @AuraEnabled public String key;
        @AuraEnabled public String kind;        // consent, queue, chase, pastDate, fatigue, link, gap
        @AuraEnabled public String severity;    // high, medium, low
        @AuraEnabled public Boolean isSuggestion = false;
        @AuraEnabled public String title;
        @AuraEnabled public String detail;
        @AuraEnabled public Id recordId;
        @AuraEnabled public String actionType;  // open, assign, filter
        @AuraEnabled public String actionLabel;
        @AuraEnabled public String filterField;
        @AuraEnabled public String filterValue;
        @AuraEnabled public String filterField2;
        @AuraEnabled public String filterValue2;
        @AuraEnabled public String setValue;        // setTier: the Tier__c value to set
        @AuraEnabled public String secondaryLabel;  // optional second button: opens the record
        @AuraEnabled public Integer score;          // setTier: points out of TIER_MAX_SCORE
        @AuraEnabled public List<Reason> reasons = new List<Reason>();
    }

    /** Why a suggestion was made, shown as chips. "positive" ones raised the score. */
    public class Reason {
        @AuraEnabled public String label;
        @AuraEnabled public Boolean positive = false;
        @AuraEnabled public Decimal amount;         // shown after the label, formatted as money
        public Reason(String label, Boolean positive, Decimal amount) {
            this.label = label;
            this.positive = positive;
            this.amount = amount;
        }
    }

    private class QueueCandidate {
        Id recordId;
        Date actDate;
        Datetime created;
        String label;
        String queueName;
    }

    public class SignalItem {
        @AuraEnabled public String key;
        @AuraEnabled public String kind;        // closedWon, newAct
        @AuraEnabled public String source;
        @AuraEnabled public String title;
        @AuraEnabled public String detail;
        @AuraEnabled public Id recordId;
        @AuraEnabled public Id accountId;
        @AuraEnabled public Id opportunityId;
        @AuraEnabled public Decimal iarr;
        @AuraEnabled public Decimal billedIarr;
        @AuraEnabled public Date signalDate;
    }

    public class ActRow {
        @AuraEnabled public Id id;
        @AuraEnabled public String name;
        @AuraEnabled public String actType;
        @AuraEnabled public String status;
        @AuraEnabled public String statusReason;
        @AuraEnabled public Date actDate;
        @AuraEnabled public Id accountId;
        @AuraEnabled public String accountName;
        @AuraEnabled public String geo;
        @AuraEnabled public String industry;
        @AuraEnabled public Decimal iarr;
        @AuraEnabled public Decimal billedIarr;
        @AuraEnabled public String ownerName;
        @AuraEnabled public Boolean ownerIsQueue = false;
        @AuraEnabled public String submitterName;
        @AuraEnabled public String contactName;
        @AuraEnabled public String source;
        @AuraEnabled public String tier;
    }

    public class Option {
        @AuraEnabled public String label;
        @AuraEnabled public String value;
        public Option(String label, String value) {
            this.label = label;
            this.value = value;
        }
    }

    public class Options {
        @AuraEnabled public List<Option> geos = new List<Option>();
        @AuraEnabled public List<Option> industries = new List<Option>();
        @AuraEnabled public List<Option> owners = new List<Option>();
        @AuraEnabled public List<Option> submitters = new List<Option>();
        @AuraEnabled public List<Option> statuses = new List<Option>();
        @AuraEnabled public List<Option> reasons = new List<Option>();
        @AuraEnabled public List<Option> sources = new List<Option>();
        @AuraEnabled public List<Option> types = new List<Option>();
        @AuraEnabled public List<Option> tiers = new List<Option>();
    }

    public class Available {
        @AuraEnabled public Boolean geo = false;
        @AuraEnabled public Boolean industry = false;
        @AuraEnabled public Boolean iarr = false;
        @AuraEnabled public Boolean billedIarr = false;
        @AuraEnabled public Boolean submitter = false;
        @AuraEnabled public Boolean owner = false;
        @AuraEnabled public Boolean statusReason = false;
        @AuraEnabled public Boolean source = false;
        @AuraEnabled public Boolean consent = false;
        @AuraEnabled public Boolean actType = false;
        @AuraEnabled public Boolean tier = false;
        @AuraEnabled public Boolean datePublished = false;
        @AuraEnabled public Boolean contact = false;
        @AuraEnabled public Boolean opportunity = false;
        @AuraEnabled public String dateField;
    }

    public class CoverageCell {
        @AuraEnabled public String key;
        @AuraEnabled public String industry;
        @AuraEnabled public String actType;
        @AuraEnabled public Integer published = 0;
        @AuraEnabled public Integer inProgress = 0;
        @AuraEnabled public Integer total = 0;
        @AuraEnabled public String level;   // covered, thin, gap
    }

    public class CoverageRow {
        @AuraEnabled public String key;
        @AuraEnabled public String label;
        @AuraEnabled public Boolean isHero = false;
        @AuraEnabled public Integer total = 0;
        @AuraEnabled public Integer gaps = 0;
        @AuraEnabled public List<CoverageCell> cells = new List<CoverageCell>();
    }

    public class Coverage {
        @AuraEnabled public List<Option> columns = new List<Option>();
        @AuraEnabled public List<CoverageRow> rows = new List<CoverageRow>();
        @AuraEnabled public Integer coveredThreshold = 2;
        @AuraEnabled public Boolean available = false;
    }

    public class KeyDate {
        @AuraEnabled public String key;
        @AuraEnabled public String name;
        @AuraEnabled public Date eventDate;
        @AuraEnabled public String category;   // event, launch, earnings, other
        @AuraEnabled public String categoryLabel;
        @AuraEnabled public Id recordId;
        @AuraEnabled public String sourceLabel; // Key date or Campaign
        @AuraEnabled public String description; // shown on hover (first 400 characters)
        @AuraEnabled public Date endDate;       // Campaign end date
        @AuraEnabled public String status;      // Campaign status
        @AuraEnabled public String icon;        // Key date: optional Icon__c override
    }

    public class WorkloadRow {
        @AuraEnabled public String key;
        @AuraEnabled public String label;
        @AuraEnabled public Boolean isQueue = false;
        @AuraEnabled public Integer total = 0;
        @AuraEnabled public List<Integer> cells = new List<Integer>();
    }

    public class Workload {
        @AuraEnabled public List<Option> months = new List<Option>();
        @AuraEnabled public List<WorkloadRow> rows = new List<WorkloadRow>();
    }

    public class Result {
        @AuraEnabled public Kpis kpis = new Kpis();
        @AuraEnabled public List<LensGroup> bySubmitter = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> byOwner = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> byMonth = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> byStatus = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> byGeo = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> byIndustry = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> byGeoIndustry = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> bySource = new List<LensGroup>();
        @AuraEnabled public List<LensGroup> byTier = new List<LensGroup>();
        @AuraEnabled public Coverage coverage = new Coverage();
        @AuraEnabled public List<ActionItem> actions = new List<ActionItem>();
        @AuraEnabled public List<SignalItem> signals = new List<SignalItem>();
        @AuraEnabled public List<ActRow> acts = new List<ActRow>();
        @AuraEnabled public Integer matchingActs = 0;
        @AuraEnabled public Options options = new Options();
        @AuraEnabled public Available available = new Available();
        @AuraEnabled public List<String> warnings = new List<String>();
        @AuraEnabled public Boolean truncated = false;
        @AuraEnabled public Map<String, String> statusColours = new Map<String, String>(); // Status__c value -> green, orange, red, default
        @AuraEnabled public List<String> storyTypes = new List<String>();                // Type__c values counted as stories
        @AuraEnabled public Id currentUserId;
        @AuraEnabled public Date today;
        @AuraEnabled public String timelineBasis = 'act';
        @AuraEnabled public String timelineGroup = 'status';
        @AuraEnabled public List<Option> timelineSeries = new List<Option>(); // stack order, bottom first
        @AuraEnabled public Integer fyStartMonth = 1;
        @AuraEnabled public Boolean fyNamedByStartYear = false;
        @AuraEnabled public Boolean targetsApply = false;  // only with no filters: targets are programme-wide
        @AuraEnabled public Boolean hasTargets = false;
        @AuraEnabled public List<KeyDate> keyDates = new List<KeyDate>();
        @AuraEnabled public Decimal avgDaysToPublish;
        @AuraEnabled public Integer publishedMeasured = 0;
        @AuraEnabled public Workload workload = new Workload();
    }

    // ------------------------------------------------------------ per-call state

    private class Ctx {
        Boolean hasTitle = false;
        Set<String> heroLower;
        Filters f;
        Config c;
        Result res;
        Map<String, Schema.SObjectField> actFields;
        Map<String, Schema.SObjectField> accFields;
        String dateF;
        Boolean dateIsDatetime = false;
        String reasonF;
        String submitterF;
        String submitterRel;
        String typeF;
        String tierF;
        String pubF;
        Boolean pubIsDatetime = false;
        Map<String, Integer> seriesTotals = new Map<String, Integer>();
        Map<String, String> seriesLabels = new Map<String, String>();
        Map<String, Decimal> pubDays = new Map<String, Decimal>();
        Map<String, Integer> pubCount = new Map<String, Integer>();
        Map<String, List<Integer>> workCells = new Map<String, List<Integer>>();
        Map<String, String> workLabels = new Map<String, String>();
        Set<String> workQueues = new Set<String>();
        List<String> tierOrder = new List<String>();
        Map<String, String> tierLabels = new Map<String, String>();
        Boolean typeIsMulti = false;
        List<String> typeValues = new List<String>();
        String consentF;
        String urlF;
        String sourceF;
        Boolean hasOwner = false;
        Boolean hasContact = false;
        Boolean hasOpp = false;
        Boolean hasGeo = false;
        Boolean hasIndustry = false;
        Boolean hasIarr = false;
        Boolean hasBilled = false;
        List<String> statusOrder = new List<String>();
        Map<String, String> statusLabels = new Map<String, String>();
        Set<String> green;
        Set<String> orange;
        Set<String> red;
        List<String> storyWords;
        Date todayDate;
        Date thisQStart;
        Date nextQStart;
        Date lastQStart;
        Date fyStart;
        Date periodStart;
        Date periodEnd;
        Map<String, CoverageCell> coverageCells = new Map<String, CoverageCell>();
        Map<String, String> industryLabels = new Map<String, String>();
        Map<String, String> typeLabels = new Map<String, String>();
        Map<Id, Decimal> accIarr = new Map<Id, Decimal>();
        Map<Id, Decimal> accBilled = new Map<Id, Decimal>();
    }

    // ------------------------------------------------------------ entry point

    @AuraEnabled
    public static Result getCommandCentre(String filtersJson, String configJson) {
        Ctx x = new Ctx();
        x.f = String.isBlank(filtersJson) ? new Filters() : (Filters) JSON.deserialize(filtersJson, Filters.class);
        x.c = String.isBlank(configJson) ? new Config() : (Config) JSON.deserialize(configJson, Config.class);
        x.res = new Result();
        x.res.currentUserId = UserInfo.getUserId();
        x.res.timelineBasis = x.f.timelineBasis == 'created' ? 'created' : 'act';

        setUpFields(x);
        setUpDates(x);
        resolveStatusColours(x);
        resolveStoryTypes(x);

        List<SObject> rows = queryActs(x);
        x.res.truncated = rows.size() >= ROW_LIMIT;
        if (x.res.truncated) {
            x.res.warnings.add('Showing the first ' + ROW_LIMIT + ' acts only. Narrow the filters for exact totals.');
        }
        aggregate(x, rows);
        buildSignals(x);
        buildOptions(x);
        return x.res;
    }

    // ------------------------------------------------------------ set-up

    private static void setUpFields(Ctx x) {
        Schema.DescribeSObjectResult actD = Act_of_Advocacy__c.SObjectType.getDescribe();
        if (!actD.isAccessible()) {
            throw err('You do not have access to Acts of Advocacy.');
        }
        x.actFields = actD.fields.getMap();
        x.accFields = Schema.SObjectType.Account.fields.getMap();
        Available a = x.res.available;

        if (!readable(x.actFields, 'Status__c') || !readable(x.actFields, 'Account__c')) {
            throw err('Act_of_Advocacy__c.Status__c and Account__c must exist and be visible to you.');
        }
        for (Schema.PicklistEntry e : x.actFields.get('status__c').getDescribe().getPicklistValues()) {
            if (e.isActive()) {
                x.statusOrder.add(e.getValue());
                x.statusLabels.put(e.getValue(), e.getLabel());
            }
        }

        if (readable(x.actFields, 'Date__c')) {
            x.dateF = 'Date__c';
        } else {
            x.dateF = 'CreatedDate';
            x.res.warnings.add('Date__c was not found on Act of Advocacy, so the timeline uses Created Date.');
        }
        Schema.DisplayType dt = x.actFields.get(x.dateF.toLowerCase()).getDescribe().getType();
        x.dateIsDatetime = dt == Schema.DisplayType.DATETIME;
        a.dateField = x.dateF;

        x.reasonF = optional(x, x.actFields, 'Status_Reason__c', 'Status Reason (Status_Reason__c)');
        a.statusReason = x.reasonF != null;

        x.submitterF = optional(x, x.actFields, 'Submitter__c', 'Submitter (Submitter__c)');
        if (x.submitterF != null) {
            Schema.DescribeFieldResult d = x.actFields.get('submitter__c').getDescribe();
            if (d.getType() == Schema.DisplayType.REFERENCE) {
                x.submitterRel = d.getRelationshipName();
            }
        }
        a.submitter = x.submitterF != null;

        x.hasOwner = readable(x.actFields, 'OwnerId');
        if (!x.hasOwner) {
            x.res.warnings.add('Act of Advocacy has no Owner (it may be the detail side of a master-detail), so the Owner/Queue lens is hidden.');
        }
        a.owner = x.hasOwner;
        x.hasContact = readable(x.actFields, 'Contact__c');
        a.contact = x.hasContact;
        x.hasOpp = readable(x.actFields, 'Opportunity__c');
        a.opportunity = x.hasOpp;

        // Type always comes from Act_of_Advocacy__c.Type__c.
        x.typeF = optional(x, x.actFields, TYPE_FIELD, 'Type (Type__c)');
        if (x.typeF != null) {
            Schema.DescribeFieldResult td = x.actFields.get(x.typeF.toLowerCase()).getDescribe();
            x.typeIsMulti = td.getType() == Schema.DisplayType.MULTIPICKLIST;
            if (td.getType() == Schema.DisplayType.PICKLIST || x.typeIsMulti) {
                for (Schema.PicklistEntry e : td.getPicklistValues()) {
                    if (e.isActive()) x.typeValues.add(e.getValue());
                }
            }
        }
        a.actType = x.typeF != null;

        // Days to publish: CreatedDate -> Date_Published__c
        x.pubF = optional(x, x.actFields, 'Date_Published__c', 'Date Published (Date_Published__c)');
        if (x.pubF != null) {
            Schema.DisplayType pt = x.actFields.get(x.pubF.toLowerCase()).getDescribe().getType();
            if (pt != Schema.DisplayType.DATE && pt != Schema.DisplayType.DATETIME) {
                x.res.warnings.add('Date_Published__c is not a date, so days to publish are not shown.');
                x.pubF = null;
            } else {
                x.pubIsDatetime = pt == Schema.DisplayType.DATETIME;
            }
        }
        a.datePublished = x.pubF != null;

        // Tier always comes from Act_of_Advocacy__c.Tier__c, in picklist order (first = highest priority).
        x.tierF = optional(x, x.actFields, 'Tier__c', 'Tier (Tier__c)');
        a.tier = x.tierF != null;
        if (x.tierF != null) {
            Schema.DescribeFieldResult tdr = x.actFields.get(x.tierF.toLowerCase()).getDescribe();
            if (tdr.getType() == Schema.DisplayType.PICKLIST) {
                for (Schema.PicklistEntry e : tdr.getPicklistValues()) {
                    if (!e.isActive()) continue;
                    x.tierOrder.add(e.getValue());
                    x.tierLabels.put(e.getValue(), e.getLabel());
                }
            }
        }
        x.consentF = optional(x, x.actFields, x.c.consentField, 'Consent field (' + x.c.consentField + ')');
        a.consent = x.consentF != null;
        x.urlF = optional(x, x.actFields, x.c.urlField, 'Content link field (' + x.c.urlField + ')');
        x.sourceF = optional(x, x.actFields, x.c.sourceField, 'Source field (' + x.c.sourceField + ')');
        a.source = x.sourceF != null;

        x.hasGeo = optional(x, x.accFields, 'GEO__c', 'Account GEO (GEO__c)') != null;
        x.hasIndustry = optional(x, x.accFields, 'Industry', 'Account Industry') != null;
        x.hasIarr = optional(x, x.accFields, 'iARR__c', 'Account iARR (iARR__c)') != null;
        x.hasBilled = optional(x, x.accFields, 'Billed_iARR__c', 'Account Billed iARR (Billed_iARR__c)') != null;
        a.geo = x.hasGeo;
        a.industry = x.hasIndustry;
        a.iarr = x.hasIarr;
        a.billedIarr = x.hasBilled;
    }

    private static void setUpDates(Ctx x) {
        x.todayDate = Date.today();
        Integer fyMonth = 1;
        Integer setMonth = x.c == null ? null : x.c.fiscalYearStartMonth;
        if (setMonth != null && setMonth >= 1 && setMonth <= 12) {
            // The component setting wins, so the Command Centre can follow the business fiscal year
            // even when Setup > Fiscal Year is left on January.
            fyMonth = setMonth;
            x.res.fyNamedByStartYear = x.c.fiscalYearName == 'start';
        } else {
            List<Organization> org = [SELECT FiscalYearStartMonth, UsesStartDateAsFiscalYearName FROM Organization LIMIT 1];
            if (!org.isEmpty() && org[0].FiscalYearStartMonth != null) {
                fyMonth = org[0].FiscalYearStartMonth;
                x.res.fyNamedByStartYear = org[0].UsesStartDateAsFiscalYearName == true;
            }
        }
        x.res.fyStartMonth = fyMonth;
        Date monthStart = Date.newInstance(x.todayDate.year(), x.todayDate.month(), 1);
        Integer sinceFy = Math.mod(x.todayDate.month() - fyMonth + 12, 12);
        x.fyStart = monthStart.addMonths(-sinceFy);
        x.thisQStart = monthStart.addMonths(-Math.mod(sinceFy, 3));
        x.nextQStart = x.thisQStart.addMonths(3);
        x.lastQStart = x.thisQStart.addMonths(-3);
        x.res.kpis.thisQuarterStart = x.thisQStart;
        x.res.today = x.todayDate;

        String p = String.isBlank(x.f.period) ? 'LAST_12_MONTHS' : x.f.period;
        if (p == 'THIS_QUARTER') {
            x.periodStart = x.thisQStart;
            x.periodEnd = x.nextQStart.addDays(-1);
        } else if (p == 'LAST_QUARTER') {
            x.periodStart = x.lastQStart;
            x.periodEnd = x.thisQStart.addDays(-1);
        } else if (p == 'THIS_FY') {
            x.periodStart = x.fyStart;
            x.periodEnd = x.fyStart.addMonths(12).addDays(-1);
        } else if (p == 'NEXT_90') {
            x.periodStart = x.todayDate;
            x.periodEnd = x.todayDate.addDays(90);
        } else if (p == 'ALL') {
            x.periodStart = null;
            x.periodEnd = null;
        } else {
            x.periodStart = x.todayDate.addMonths(-12);
            x.periodEnd = x.todayDate;
        }
    }

    // ------------------------------------------------------------ query

    private static List<SObject> queryActs(Ctx x) {
        List<String> sel = new List<String>{ 'Id', 'Name', 'Status__c', 'Account__c', 'Account__r.Name', 'CreatedDate' };
        addField(sel, x.dateF);
        if (x.hasGeo) sel.add('Account__r.GEO__c');
        if (x.hasIndustry) sel.add('Account__r.Industry');
        if (x.hasIarr) sel.add('Account__r.iARR__c');
        if (x.hasBilled) sel.add('Account__r.Billed_iARR__c');
        addField(sel, x.reasonF);
        if (x.hasOwner) {
            sel.add('OwnerId');
            sel.add('Owner.Name');
            sel.add('Owner.Type');
        }
        if (x.submitterF != null) {
            sel.add(x.submitterF);
            if (x.submitterRel != null) sel.add(x.submitterRel + '.Name');
        }
        if (x.hasContact) {
            sel.add('Contact__c');
            sel.add('Contact__r.Name');
            x.hasTitle = Schema.SObjectType.Contact.fields.Title.isAccessible();
            if (x.hasTitle) sel.add('Contact__r.Title');
        }
        addField(sel, x.typeF);
        addField(sel, x.consentF);
        addField(sel, x.urlF);
        addField(sel, x.sourceF);
        addField(sel, x.tierF);
        addField(sel, x.pubF);

        List<String> conds = new List<String>();
        Map<String, Object> binds = new Map<String, Object>();
        addCondition(conds, binds, x.hasGeo ? 'Account__r.GEO__c' : null, x.f.geo, 'geo');
        addCondition(conds, binds, x.hasIndustry ? 'Account__r.Industry' : null, x.f.industry, 'industry');
        addCondition(conds, binds, 'Status__c', x.f.status, 'status');
        addCondition(conds, binds, x.reasonF, x.f.statusReason, 'reason');
        addCondition(conds, binds, x.sourceF, x.f.source, 'source');
        if (x.typeIsMulti && String.isNotBlank(x.f.actType) && x.f.actType != NONE) {
            conds.add(x.typeF + ' INCLUDES (:actType)');
            binds.put('actType', x.f.actType);
        } else {
            addCondition(conds, binds, x.typeF, x.f.actType, 'actType');
        }
        addCondition(conds, binds, x.tierF, x.f.tier, 'tier');
        addOwnerCondition(x, conds, binds);
        addCondition(conds, binds, x.submitterF, x.f.submitterId, 'submitter');

        String soql = 'SELECT ' + String.join(sel, ', ') + ' FROM ' + OBJ +
            (conds.isEmpty() ? '' : ' WHERE ' + String.join(conds, ' AND ')) +
            ' ORDER BY ' + x.dateF + ' DESC NULLS LAST LIMIT ' + ROW_LIMIT;
        return Database.queryWithBinds(soql, binds, AccessLevel.USER_MODE);
    }

    // ------------------------------------------------------------ aggregate

    private static void aggregate(Ctx x, List<SObject> rows) {
        Kpis k = x.res.kpis;
        Date yearAgo = x.todayDate.addMonths(-12);
        Integer fMonths = x.c.fatigueMonths == null ? 6 : x.c.fatigueMonths;
        Integer fThreshold = x.c.fatigueThreshold == null ? 3 : x.c.fatigueThreshold;
        Date fatigueStart = x.todayDate.addMonths(-fMonths);
        Date monthStart = Date.newInstance(x.todayDate.year(), x.todayDate.month(), 1);
        Date nextMonth = monthStart.addMonths(1);

        Set<Id> advocates = new Set<Id>();
        Set<Id> influenced = new Set<Id>();
        Map<Id, Integer> fatigueCount = new Map<Id, Integer>();
        Map<Id, String> contactNames = new Map<Id, String>();

        Map<String, LensGroup> submitters = new Map<String, LensGroup>();
        Map<String, LensGroup> owners = new Map<String, LensGroup>();
        Map<String, LensGroup> months = new Map<String, LensGroup>();
        Map<String, LensGroup> statuses = new Map<String, LensGroup>();
        Map<String, LensGroup> geos = new Map<String, LensGroup>();
        Map<String, LensGroup> industries = new Map<String, LensGroup>();
        Map<String, LensGroup> geoIndustry = new Map<String, LensGroup>();
        Map<String, LensGroup> sources = new Map<String, LensGroup>();
        Map<String, LensGroup> tiers = new Map<String, LensGroup>();
        for (String t : x.tierOrder) {
            bucket(tiers, t, x.tierLabels.get(t));
        }
        for (String s : x.statusOrder) {
            bucket(statuses, s, x.statusLabels.get(s));
        }

        List<ActionItem> consent = new List<ActionItem>();
        List<ActionItem> queue = new List<ActionItem>();
        List<QueueCandidate> queued = new List<QueueCandidate>();
        List<ActionItem> tierSuggestions = new List<ActionItem>();
        List<ActionItem> chase = new List<ActionItem>();
        List<ActionItem> pastDate = new List<ActionItem>();
        List<ActionItem> noLink = new List<ActionItem>();

        for (SObject r : rows) {
            String status = (String) r.get('Status__c');
            String st = status == null ? '' : status.toLowerCase();
            Boolean isGreen = x.green.contains(st);
            Boolean isRed = x.red.contains(st);
            Boolean isOrange = x.orange.contains(st);
            Boolean isOpen = !isGreen && !isRed;
            Date d = asDate(r.get(x.dateF), x.dateIsDatetime);
            // New requests (often sitting in a queue) may have no date yet: place them by when they were created.
            Date created = ((Datetime) r.get('CreatedDate')).date();
            Boolean byCreated = x.f.timelineBasis == 'created';
            // The Timeline's date: the act's own date, or when the record was created.
            Date basisDate = byCreated ? created : d;
            // Period placement: the same date; undated acts fall back to when they were created.
            Date viewDate = byCreated ? created : (d != null ? d : created);
            Id accId = (Id) r.get('Account__c');
            SObject acc = r.getSObject('Account__r');
            if (accId != null && acc != null) {
                if (x.hasIarr) x.accIarr.put(accId, nz((Decimal) acc.get('iARR__c')));
                if (x.hasBilled) x.accBilled.put(accId, nz((Decimal) acc.get('Billed_iARR__c')));
            }
            String actType = x.typeF == null ? null : text(r.get(x.typeF));
            List<String> actTypes = splitTypes(actType);
            Boolean isStory = false;
            for (String t : actTypes) {
                if (x.storyWords.contains(t.toLowerCase())) isStory = true;
            }
            Id contactId = x.hasContact ? (Id) r.get('Contact__c') : null;
            String contactName = null;
            String contactTitle = null;
            if (contactId != null) {
                SObject c = r.getSObject('Contact__r');
                contactName = c == null ? null : (String) c.get('Name');
                contactTitle = c == null || !x.hasTitle ? null : (String) c.get('Title');
                contactNames.put(contactId, contactName);
            }

            // ---- headline metrics (all matching acts, whatever the period)
            if (d != null && d >= yearAgo && d <= x.todayDate) {
                if (contactId != null) advocates.add(contactId);
                if (!isRed && accId != null) influenced.add(accId);
            }
            if (isOpen && isStory) {
                k.storiesInProduction++;
                if (d != null && d >= monthStart && d < nextMonth) k.storiesDueThisMonth++;
            }
            if (d != null && d >= x.thisQStart && d < x.nextQStart) k.actsThisQuarter++;
            if (d != null && d >= x.lastQStart && d < x.thisQStart) k.actsLastQuarter++;
            if (isOpen) {
                k.openActs++;
                if (d != null && d < x.todayDate) k.openPastDate++;
            }
            if (contactId != null && d != null && d >= fatigueStart && d <= x.todayDate && !isRed) {
                fatigueCount.put(contactId, (fatigueCount.containsKey(contactId) ? fatigueCount.get(contactId) : 0) + 1);
            }

            // ---- needs action (open acts, whatever the period)
            String label = actLabel(r, actType, acc);
            if (isOpen && x.consentF != null) {
                String cv = text(r.get(x.consentF));
                String state = consentState(cv);
                if (state != 'yes' && state != 'pending') {
                    consent.add(action(r.Id, 'consent', 'high', false,
                        state == 'no' ? 'Consent refused: ' + label : 'Confirm consent: ' + label,
                        state == 'no' ? 'The customer has not agreed. Don’t use this externally.' : 'No consent recorded yet for this act.',
                        'open', 'Open'));
                }
            }
            if (isOpen && x.hasOwner && 'Queue'.equals(ownerType(r))) {
                // Judged after the loop, once we know when each act went into its queue (Owner field history).
                QueueCandidate qc = new QueueCandidate();
                qc.recordId = r.Id;
                qc.actDate = d;
                qc.created = (Datetime) r.get('CreatedDate');
                qc.label = label;
                qc.queueName = ownerName(r);
                queued.add(qc);
            }
            if (isOpen && x.tierF != null && String.isBlank(text(r.get(x.tierF))) && !x.tierOrder.isEmpty()) {
                tierSuggestions.add(tierSuggestion(x, r.Id, label, acc, contactTitle));
            }
            if (isOrange && d != null && d.daysBetween(x.todayDate) > CHASE_DAYS) {
                chase.add(action(r.Id, 'chase', 'medium', false, 'Chase approval: ' + label,
                    status + ' for ' + d.daysBetween(x.todayDate) + ' days.', 'open', 'Open'));
            }
            if (isOpen && !isOrange && d != null && d < x.todayDate && status == firstStatus(x)) {
                pastDate.add(action(r.Id, 'pastDate', 'medium', false, 'Past its date: ' + label,
                    'Dated ' + d.format() + ' but still ' + status + '.', 'open', 'Open'));
            }
            if (isGreen && x.urlF != null && String.isBlank(text(r.get(x.urlF)))) {
                noLink.add(action(r.Id, 'link', 'low', false, 'Add the content link: ' + label,
                    'Published, but sellers can’t find the content.', 'open', 'Open'));
            }

            // ---- lenses and list (only acts inside the period, month and quick filter)
            // ---- Timeline: every filter and click applies except the month itself (so all months stay visible),
            // and future-dated acts up to 12 months ahead are included so planned work shows.
            if (inView(x, d, viewDate, basisDate, isOpen, isStory, true)) {
                String mk = monthKey(basisDate);
                String ml = monthLabel(basisDate);
                LensGroup mg = bucket(months, mk, ml);
                tally(mg, accId, isGreen, isOpen);
                Boolean ahead = basisDate != null && basisDate > x.todayDate;
                if (ahead) mg.future++;
                // Stack segment(s) for this act under the chosen "Group by".
                String tlGeo = x.hasGeo && acc != null ? text(acc.get('GEO__c')) : null;
                String tlInd = x.hasIndustry && acc != null ? text(acc.get('Industry')) : null;
                String tlTier = x.tierF == null ? null : text(r.get(x.tierF));
                for (String segKey : segmentKeys(x, isGreen, isRed, isOrange, ahead, byCreated, d, tlTier, actTypes, tlInd, tlGeo)) {
                    tally(bucket(mg.childMap, segKey, x.seriesLabels.get(segKey)), accId, isGreen, isOpen);
                    x.seriesTotals.put(segKey, (x.seriesTotals.containsKey(segKey) ? x.seriesTotals.get(segKey) : 0) + 1);
                }
            }

            // Days to publish, by the month it was published (all filters except period and month apply).
            if (x.pubF != null) {
                Date pub = asDate(r.get(x.pubF), x.pubIsDatetime);
                if (pub != null && pub >= created) {
                    String pk = monthKey(pub);
                    x.pubDays.put(pk, (x.pubDays.containsKey(pk) ? x.pubDays.get(pk) : 0) + created.daysBetween(pub));
                    x.pubCount.put(pk, (x.pubCount.containsKey(pk) ? x.pubCount.get(pk) : 0) + 1);
                }
            }

            // Workload: open acts per owner for this month and the next five (by act date).
            if (x.hasOwner && isOpen && d != null && d >= monthStart && d < monthStart.addMonths(6)) {
                String ok = String.valueOf(r.get('OwnerId'));
                if (!x.workCells.containsKey(ok)) {
                    x.workCells.put(ok, new List<Integer>{ 0, 0, 0, 0, 0, 0 });
                    x.workLabels.put(ok, ownerName(r));
                    if ('Queue'.equals(ownerType(r))) x.workQueues.add(ok);
                }
                Integer idx = monthStart.monthsBetween(Date.newInstance(d.year(), d.month(), 1));
                x.workCells.get(ok)[idx] = x.workCells.get(ok)[idx] + 1;
            }

            if (!inView(x, d, viewDate, basisDate, isOpen, isStory, false)) continue;
            x.res.matchingActs++;

            if (x.submitterF != null) {
                Object sv = r.get(x.submitterF);
                String key = sv == null ? NONE : String.valueOf(sv);
                String lbl = sv == null ? 'No submitter' : String.valueOf(sv);
                if (sv != null && x.submitterRel != null) {
                    SObject s = r.getSObject(x.submitterRel);
                    if (s != null) lbl = (String) s.get('Name');
                }
                tally(bucket(submitters, key, lbl), accId, isGreen, isOpen);
            }
            if (x.hasOwner) {
                LensGroup g = bucket(owners, String.valueOf(r.get('OwnerId')), ownerName(r));
                g.isQueue = 'Queue'.equals(ownerType(r));
                tally(g, accId, isGreen, isOpen);
            }

            String sk = status == null ? NONE : status;
            LensGroup sg = bucket(statuses, sk, status == null ? 'No status' : (x.statusLabels.containsKey(status) ? x.statusLabels.get(status) : status));
            tally(sg, accId, isGreen, isOpen);
            if (x.reasonF != null) {
                String reason = text(r.get(x.reasonF));
                tally(bucket(sg.childMap, reason == null ? NONE : reason, reason == null ? 'No reason' : reason), accId, isGreen, isOpen);
            }

            String geo = x.hasGeo && acc != null ? text(acc.get('GEO__c')) : null;
            String ind = x.hasIndustry && acc != null ? text(acc.get('Industry')) : null;
            if (x.hasGeo) tally(bucket(geos, geo == null ? NONE : geo, geo == null ? 'No geo' : geo), accId, isGreen, isOpen);
            if (x.hasIndustry) tally(bucket(industries, ind == null ? NONE : ind, ind == null ? 'No industry' : ind), accId, isGreen, isOpen);
            if (x.hasGeo && x.hasIndustry) {
                LensGroup gg = bucket(geoIndustry, geo == null ? NONE : geo, geo == null ? 'No geo' : geo);
                tally(gg, accId, isGreen, isOpen);
                tally(bucket(gg.childMap, ind == null ? NONE : ind, ind == null ? 'No industry' : ind), accId, isGreen, isOpen);
            }
            if (x.sourceF != null) {
                String src = text(r.get(x.sourceF));
                tally(bucket(sources, src == null ? NONE : src, src == null ? 'No source' : src), accId, isGreen, isOpen);
            }
            if (x.tierF != null) {
                String tv = text(r.get(x.tierF));
                String tl = tv == null ? 'No tier' : (x.tierLabels.containsKey(tv) ? x.tierLabels.get(tv) : tv);
                tally(bucket(tiers, tv == null ? NONE : tv, tl), accId, isGreen, isOpen);
            }
            if (x.typeF != null && x.hasIndustry && !isRed) {
                String ik = ind == null ? NONE : ind;
                x.industryLabels.put(ik, ind == null ? 'No industry' : ind);
                List<String> typeKeys = actTypes.isEmpty() ? new List<String>{ NONE } : actTypes;
                for (String tk : typeKeys) {
                    if (tk == NONE) x.typeLabels.put(NONE, 'No type');
                    else if (!x.typeLabels.containsKey(tk)) x.typeLabels.put(tk, tk);
                    CoverageCell cell = x.coverageCells.get(ik + '|' + tk);
                    if (cell == null) {
                        cell = new CoverageCell();
                        cell.key = ik + '|' + tk;
                        cell.industry = ik;
                        cell.actType = tk;
                        x.coverageCells.put(cell.key, cell);
                    }
                    cell.total++;
                    if (isGreen) cell.published++;
                    if (isOpen) cell.inProgress++;
                }
            }

            if (x.res.acts.size() < LIST_LIMIT) {
                x.res.acts.add(toRow(x, r, d, actType, status, acc, contactName));
            }
        }

        // ---- headline totals
        k.activeAdvocates = advocates.size();
        k.influencedAccounts = influenced.size();
        for (Id a : influenced) {
            k.influencedIarr += x.accIarr.containsKey(a) ? x.accIarr.get(a) : 0;
            k.influencedBilledIarr += x.accBilled.containsKey(a) ? x.accBilled.get(a) : 0;
        }
        List<ActionItem> fatigue = new List<ActionItem>();
        for (Id cid : fatigueCount.keySet()) {
            if (fatigueCount.get(cid) >= fThreshold) {
                k.fatiguedContacts++;
                fatigue.add(action(cid, 'fatigue', 'medium', true,
                    (contactNames.get(cid) == null ? 'A contact' : contactNames.get(cid)) + ' asked ' + fatigueCount.get(cid) + ' times in ' + fMonths + ' months',
                    'Suggestion: give them a break and ask someone else at the account next.', 'open', 'Open contact'));
            }
        }

        // ---- lenses: finish and sort
        x.res.bySubmitter = finish(x, submitters, 'count');
        x.res.byOwner = finish(x, owners, 'count');
        finishTimeline(x, months);
        x.res.byStatus = finish(x, statuses, 'none');
        x.res.byGeo = finish(x, geos, 'count');
        x.res.byIndustry = finish(x, industries, 'count');
        x.res.byGeoIndustry = finish(x, geoIndustry, 'count');
        x.res.bySource = finish(x, sources, 'count');
        // Tiers stay in picklist order (Tier 1 first); "No tier" goes last.
        x.res.byTier = finish(x, tiers, 'none');
        Integer noTier = -1;
        for (Integer i = 0; i < x.res.byTier.size(); i++) {
            if (x.res.byTier[i].key == NONE) noTier = i;
        }
        if (noTier > -1) x.res.byTier.add(x.res.byTier.remove(noTier));

        buildCoverage(x);

        // ---- suggestions from the lenses: hero gaps with money behind them
        List<ActionItem> gaps = new List<ActionItem>();
        gaps.addAll(coverageSuggestions(x));
        gaps.addAll(gapSuggestions(x, x.res.byIndustry, 'industry', 'Industry'));
        gaps.addAll(gapSuggestions(x, x.res.byGeo, 'geo', 'Geo'));

        // ---- queue: warnings for acts due soon (or long waiting), suggestions for acts planned further out
        List<ActionItem> planOwner = new List<ActionItem>();
        queueActions(x, queued, queue, planOwner);

        // ---- tier: highest scores first, so the most important acts get a Tier first
        sortByScore(tierSuggestions);

        // ---- needs action: warnings first (most urgent first), then suggestions
        List<ActionItem> ordered = new List<ActionItem>();
        ordered.addAll(cap(consent, 5));
        ordered.addAll(cap(queue, 5));
        ordered.addAll(cap(chase, 4));
        ordered.addAll(cap(pastDate, 4));
        ordered.addAll(cap(noLink, 3));
        ordered.addAll(cap(tierSuggestions, 5));
        ordered.addAll(cap(planOwner, 4));
        ordered.addAll(cap(fatigue, 3));
        ordered.addAll(cap(gaps, 4));
        x.res.actions = ordered;
    }

    // ------------------------------------------------------------ coverage (Industry x Type whitespace)

    private static void buildCoverage(Ctx x) {
        Coverage cov = x.res.coverage;
        cov.available = x.typeF != null && x.hasIndustry;
        cov.coveredThreshold = x.c.coveredThreshold == null || x.c.coveredThreshold < 1 ? 2 : x.c.coveredThreshold;
        if (!cov.available) return;

        // Columns: every Type__c picklist value, so types with nothing yet still show as gaps.
        Schema.DescribeFieldResult td = x.actFields.get(x.typeF.toLowerCase()).getDescribe();
        List<String> typeKeys = new List<String>();
        if (td.getType() == Schema.DisplayType.PICKLIST || td.getType() == Schema.DisplayType.MULTIPICKLIST) {
            for (Schema.PicklistEntry e : td.getPicklistValues()) {
                if (!e.isActive()) continue;
                typeKeys.add(e.getValue());
                x.typeLabels.put(e.getValue(), e.getLabel());
            }
        } else {
            List<String> seen = new List<String>(x.typeLabels.keySet());
            seen.sort();
            for (String k : seen) if (k != NONE) typeKeys.add(k);
        }
        if (x.typeLabels.containsKey(NONE)) typeKeys.add(NONE);
        for (String k : typeKeys) cov.columns.add(new Option(x.typeLabels.get(k), k));

        // Rows: hero industries first (always shown), then the busiest other industries.
        Map<String, String> industryValues = new Map<String, String>();
        if (x.hasIndustry) {
            for (Schema.PicklistEntry e : x.accFields.get('industry').getDescribe().getPicklistValues()) {
                industryValues.put(e.getValue().toLowerCase(), e.getValue());
                industryValues.put(e.getLabel().toLowerCase(), e.getValue());
                if (!x.industryLabels.containsKey(e.getValue())) x.industryLabels.put(e.getValue(), e.getLabel());
            }
        }
        List<String> rowKeys = new List<String>();
        Set<String> heroKeys = new Set<String>();
        if (String.isNotBlank(x.c.heroIndustries)) {
            for (String h : x.c.heroIndustries.split(',')) {
                String t = h.trim();
                if (String.isBlank(t)) continue;
                String key = industryValues.containsKey(t.toLowerCase()) ? industryValues.get(t.toLowerCase()) : t;
                if (!x.industryLabels.containsKey(key)) x.industryLabels.put(key, t);
                if (!heroKeys.contains(key)) {
                    heroKeys.add(key);
                    rowKeys.add(key);
                }
            }
        }
        Map<String, Integer> totals = new Map<String, Integer>();
        for (CoverageCell c : x.coverageCells.values()) {
            totals.put(c.industry, (totals.containsKey(c.industry) ? totals.get(c.industry) : 0) + c.total);
        }
        List<CountSort> others = new List<CountSort>();
        for (String k : totals.keySet()) {
            if (!heroKeys.contains(k)) others.add(new CountSort(k, totals.get(k), k == NONE));
        }
        others.sort();
        for (Integer i = 0; i < others.size() && i < COVERAGE_OTHER_ROWS; i++) rowKeys.add(others[i].key);

        for (String ik : rowKeys) {
            CoverageRow row = new CoverageRow();
            row.key = ik;
            row.label = x.industryLabels.containsKey(ik) ? x.industryLabels.get(ik) : ik;
            row.isHero = heroKeys.contains(ik);
            for (String tk : typeKeys) {
                CoverageCell c = x.coverageCells.get(ik + '|' + tk);
                if (c == null) {
                    c = new CoverageCell();
                    c.key = ik + '|' + tk;
                    c.industry = ik;
                    c.actType = tk;
                }
                c.level = c.published >= cov.coveredThreshold ? 'covered' : (c.published > 0 ? 'thin' : 'gap');
                if (c.level == 'gap') row.gaps++;
                row.total += c.total;
                row.cells.add(c);
            }
            cov.rows.add(row);
        }
    }

    /** "No published <type> for <industry>": hero industries first, else the busiest industries. */
    private static List<ActionItem> coverageSuggestions(Ctx x) {
        List<ActionItem> out = new List<ActionItem>();
        Coverage cov = x.res.coverage;
        if (!cov.available) return out;
        Boolean anyHero = false;
        for (CoverageRow r : cov.rows) if (r.isHero) anyHero = true;
        Integer rowsChecked = 0;
        for (CoverageRow r : cov.rows) {
            if (r.key == NONE || (anyHero && !r.isHero)) continue;
            if (!anyHero && ++rowsChecked > 3) break;
            for (CoverageCell c : r.cells) {
                if (c.level != 'gap' || c.actType == NONE) continue;
                String typeLabel = x.typeLabels.containsKey(c.actType) ? x.typeLabels.get(c.actType) : c.actType;
                ActionItem a = action(null, 'coverage', 'low', true,
                    'Whitespace: no published ' + typeLabel + ' in ' + r.label,
                    (c.inProgress > 0 ? c.inProgress + ' in progress. Suggestion: push one over the line.' : 'Nothing in progress. Suggestion: find a ' + r.label + ' customer for a ' + typeLabel + '.'),
                    'filter', 'Show ' + r.label + ' · ' + typeLabel);
                a.key = 'coverage-' + c.key;
                a.filterField = 'industry';
                a.filterValue = r.key;
                a.filterField2 = 'actType';
                a.filterValue2 = c.actType;
                out.add(a);
                if (out.size() >= 3) return out;
            }
        }
        return out;
    }

    private class CountSort implements Comparable {
        String key;
        Integer total;
        Boolean atEnd;
        public CountSort(String key, Integer total, Boolean atEnd) {
            this.key = key;
            this.total = total;
            this.atEnd = atEnd;
        }
        public Integer compareTo(Object other) {
            CountSort o = (CountSort) other;
            if (atEnd != o.atEnd) return atEnd ? 1 : -1;
            if (total != o.total) return total > o.total ? -1 : 1;
            return key < o.key ? -1 : (key > o.key ? 1 : 0);
        }
    }

    private static List<ActionItem> gapSuggestions(Ctx x, List<LensGroup> groups, String field, String fieldLabel) {
        List<ActionItem> out = new List<ActionItem>();
        List<LensGroup> sorted = new List<LensGroup>(groups);
        for (LensGroup g : sorted) {
            if (g.key == NONE || g.published > 0 || g.count == 0) continue;
            ActionItem a = action(null, 'gap', 'low', true,
                'No published acts in ' + g.label + ' this period',
                g.count + ' act' + (g.count == 1 ? '' : 's') + ' still in progress across ' + g.accountCount + ' account' + (g.accountCount == 1 ? '' : 's') +
                    (x.hasIarr ? ' (' + money(g.iarr) + ' iARR)' : '') + '. Suggestion: prioritise one to publish.',
                'filter', 'Show ' + g.label);
            a.filterField = field;
            a.filterValue = g.key;
            a.key = 'gap-' + field + '-' + g.key;
            out.add(a);
        }
        return out;
    }

    // ------------------------------------------------------------ signals

    private static void buildSignals(Ctx x) {
        List<SignalItem> out = new List<SignalItem>();
        Integer days = x.c.signalDays == null ? 30 : x.c.signalDays;
        Integer newDays = x.c.newActDays == null ? 7 : x.c.newActDays;

        // 1. Closed-won opportunities on accounts with no act yet
        if (Schema.SObjectType.Opportunity.isAccessible()) {
            Date since = x.todayDate.addDays(-days);
            Date untilDate = x.todayDate;
            List<String> sel = new List<String>{ 'Id', 'Name', 'AccountId', 'Account.Name', 'CloseDate' };
            if (x.hasIarr) sel.add('Account.iARR__c');
            if (x.hasBilled) sel.add('Account.Billed_iARR__c');
            List<String> conds = new List<String>{ 'IsWon = true', 'CloseDate >= :since', 'CloseDate <= :untilDate', 'AccountId != null' };
            Map<String, Object> binds = new Map<String, Object>{ 'since' => since, 'untilDate' => untilDate };
            addCondition(conds, binds, x.hasGeo ? 'Account.GEO__c' : null, x.f.geo, 'geo');
            addCondition(conds, binds, x.hasIndustry ? 'Account.Industry' : null, x.f.industry, 'industry');
            List<Opportunity> opps = Database.queryWithBinds(
                'SELECT ' + String.join(sel, ', ') + ' FROM Opportunity WHERE ' + String.join(conds, ' AND ') + ' ORDER BY CloseDate DESC LIMIT 100',
                binds, AccessLevel.USER_MODE);
            Set<Id> accIds = new Set<Id>();
            for (Opportunity o : opps) accIds.add(o.AccountId);
            Set<Id> withActs = new Set<Id>();
            if (!accIds.isEmpty()) {
                for (SObject ar : Database.queryWithBinds(
                        'SELECT Account__c a FROM ' + OBJ + ' WHERE Account__c IN :accIds GROUP BY Account__c',
                        new Map<String, Object>{ 'accIds' => accIds }, AccessLevel.USER_MODE)) {
                    withActs.add((Id) ar.get('a'));
                }
            }
            Set<Id> shown = new Set<Id>();
            for (Opportunity o : opps) {
                if (withActs.contains(o.AccountId) || shown.contains(o.AccountId)) continue;
                shown.add(o.AccountId);
                SignalItem s = new SignalItem();
                s.key = 'opp-' + o.Id;
                s.kind = 'closedWon';
                s.source = 'Closed-won opportunity';
                s.title = o.Account.Name;
                s.detail = o.Name + ' · won ' + o.CloseDate.format() + ' · no act yet';
                s.recordId = o.Id;
                s.accountId = o.AccountId;
                s.opportunityId = o.Id;
                s.signalDate = o.CloseDate;
                SObject acc = o.getSObject('Account');
                if (acc != null && x.hasIarr) s.iarr = (Decimal) acc.get('iARR__c');
                if (acc != null && x.hasBilled) s.billedIarr = (Decimal) acc.get('Billed_iARR__c');
                out.add(s);
            }
        }

        // 2. New acts still at the first status
        String firstValue = firstStatus(x);
        if (firstValue != null) {
            Datetime createdSince = Datetime.now().addDays(-newDays);
            List<String> sel = new List<String>{ 'Id', 'Name', 'Account__c', 'Account__r.Name', 'CreatedDate' };
            if (x.hasIarr) sel.add('Account__r.iARR__c');
            if (x.hasBilled) sel.add('Account__r.Billed_iARR__c');
            addField(sel, x.typeF);
            addField(sel, x.sourceF);
            List<String> conds = new List<String>{ 'CreatedDate >= :createdSince', 'Status__c = :firstValue' };
            Map<String, Object> binds = new Map<String, Object>{ 'createdSince' => createdSince, 'firstValue' => firstValue };
            addCondition(conds, binds, x.hasGeo ? 'Account__r.GEO__c' : null, x.f.geo, 'geo');
            addCondition(conds, binds, x.hasIndustry ? 'Account__r.Industry' : null, x.f.industry, 'industry');
            for (SObject r : Database.queryWithBinds(
                    'SELECT ' + String.join(sel, ', ') + ' FROM ' + OBJ + ' WHERE ' + String.join(conds, ' AND ') + ' ORDER BY CreatedDate DESC LIMIT 20',
                    binds, AccessLevel.USER_MODE)) {
                SignalItem s = new SignalItem();
                SObject acc = r.getSObject('Account__r');
                String actType = x.typeF == null ? null : text(r.get(x.typeF));
                s.key = 'act-' + r.Id;
                s.kind = 'newAct';
                s.source = x.sourceF == null ? 'New act' : (text(r.get(x.sourceF)) == null ? 'New act' : text(r.get(x.sourceF)));
                s.title = acc == null ? (String) r.get('Name') : (String) acc.get('Name');
                s.detail = (actType == null ? (String) r.get('Name') : actType) + ' · ' + firstValue;
                s.recordId = r.Id;
                s.accountId = (Id) r.get('Account__c');
                s.signalDate = ((Datetime) r.get('CreatedDate')).date();
                if (acc != null && x.hasIarr) s.iarr = (Decimal) acc.get('iARR__c');
                if (acc != null && x.hasBilled) s.billedIarr = (Decimal) acc.get('Billed_iARR__c');
                out.add(s);
            }
        }

        // newest first
        List<SignalSort> sortable = new List<SignalSort>();
        for (SignalItem s : out) sortable.add(new SignalSort(s));
        sortable.sort();
        for (Integer i = 0; i < sortable.size() && i < 15; i++) x.res.signals.add(sortable[i].item);
    }

    private class SignalSort implements Comparable {
        SignalItem item;
        public SignalSort(SignalItem item) {
            this.item = item;
        }
        public Integer compareTo(Object other) {
            Date a = item.signalDate;
            Date b = ((SignalSort) other).item.signalDate;
            if (a == b) return 0;
            if (a == null) return 1;
            if (b == null) return -1;
            return a > b ? -1 : 1;
        }
    }

    // ------------------------------------------------------------ filter menus

    private static void buildOptions(Ctx x) {
        Options o = x.res.options;
        for (String s : x.statusOrder) o.statuses.add(new Option(x.statusLabels.get(s), s));
        if (x.reasonF != null) o.reasons = picklistOrDistinct(x, x.actFields, x.reasonF, x.reasonF);
        if (x.sourceF != null) o.sources = picklistOrDistinct(x, x.actFields, x.sourceF, x.sourceF);
        if (x.typeF != null) o.types = picklistOrDistinct(x, x.actFields, x.typeF, x.typeF);
        if (x.tierF != null) o.tiers = picklistOrDistinct(x, x.actFields, x.tierF, x.tierF);
        if (x.hasGeo) o.geos = picklistOrDistinct(x, x.accFields, 'GEO__c', 'Account__r.GEO__c');
        if (x.hasIndustry) o.industries = picklistOrDistinct(x, x.accFields, 'Industry', 'Account__r.Industry');

        if (x.hasOwner) {
            Set<Id> ids = new Set<Id>();
            for (SObject ar : Database.query('SELECT OwnerId o FROM ' + OBJ + ' GROUP BY OwnerId LIMIT 200', AccessLevel.USER_MODE)) {
                ids.add((Id) ar.get('o'));
            }
            for (User u : [SELECT Id, Name FROM User WHERE Id IN :ids ORDER BY Name]) o.owners.add(new Option(u.Name, u.Id));
            for (Group g : [SELECT Id, Name FROM Group WHERE Id IN :ids AND Type = 'Queue' ORDER BY Name]) o.owners.add(new Option(g.Name + ' (queue)', g.Id));
        }
        if (x.submitterF != null) {
            if (x.submitterRel != null) {
                Set<Id> ids = new Set<Id>();
                for (SObject ar : Database.query('SELECT ' + x.submitterF + ' s FROM ' + OBJ + ' WHERE ' + x.submitterF + ' != null GROUP BY ' + x.submitterF + ' LIMIT 200', AccessLevel.USER_MODE)) {
                    ids.add((Id) ar.get('s'));
                }
                if (!ids.isEmpty()) {
                    Schema.SObjectType target = new List<Id>(ids)[0].getSObjectType();
                    for (SObject s : Database.queryWithBinds('SELECT Id, Name FROM ' + target + ' WHERE Id IN :ids ORDER BY Name',
                            new Map<String, Object>{ 'ids' => ids }, AccessLevel.USER_MODE)) {
                        o.submitters.add(new Option((String) s.get('Name'), s.Id));
                    }
                }
            } else {
                o.submitters = picklistOrDistinct(x, x.actFields, x.submitterF, x.submitterF);
            }
        }
    }

    private static List<Option> picklistOrDistinct(Ctx x, Map<String, Schema.SObjectField> fm, String field, String path) {
        List<Option> out = new List<Option>();
        Schema.DescribeFieldResult d = fm.get(field.toLowerCase()).getDescribe();
        if (d.getType() == Schema.DisplayType.PICKLIST || d.getType() == Schema.DisplayType.MULTIPICKLIST) {
            for (Schema.PicklistEntry e : d.getPicklistValues()) {
                if (e.isActive()) out.add(new Option(e.getLabel(), e.getValue()));
            }
            return out;
        }
        for (SObject ar : Database.query('SELECT ' + path + ' v FROM ' + OBJ + ' WHERE ' + path + ' != null GROUP BY ' + path + ' ORDER BY ' + path + ' LIMIT 200', AccessLevel.USER_MODE)) {
            String v = String.valueOf(ar.get('v'));
            out.add(new Option(v, v));
        }
        return out;
    }

    // ------------------------------------------------------------ helpers

    /** d = the act's own date (may be null); viewDate = d, or the created date when d is empty. */
    /**
     * d = the act's own date (may be null); viewDate = the date used for the period;
     * basisDate = the Timeline's date (act date or created date).
     * forTimeline: ignore the month filter, and let future-dated acts (up to 12 months ahead) through.
     */
    private static Boolean inView(Ctx x, Date d, Date viewDate, Date basisDate, Boolean isOpen, Boolean isStory, Boolean forTimeline) {
        Boolean plannedAhead = forTimeline && basisDate != null && basisDate > x.todayDate
            && basisDate <= x.todayDate.addMonths(12) && (x.periodStart == null || basisDate >= x.periodStart);
        if (x.periodStart != null && !plannedAhead && (viewDate == null || viewDate < x.periodStart || viewDate > x.periodEnd)) return false;
        if (!forTimeline && String.isNotBlank(x.f.month) && monthKey(basisDate) != x.f.month) return false;
        if (x.f.quick == 'stories' && !(isOpen && isStory)) return false;
        if (x.f.quick == 'open' && !isOpen) return false;
        if (x.f.quick == 'qtd' && (d == null || d < x.thisQStart || d >= x.nextQStart)) return false;
        return true;
    }

    // ------------------------------------------------------------ timeline extras

    private static final List<String> STATUS_SERIES = new List<String>{ 'published', 'inProgress', 'onHold', 'slipped', 'planned', 'cancelled' };
    private static final Map<String, String> STATUS_SERIES_LABELS = new Map<String, String>{
        'published' => 'Published',
        'inProgress' => 'In progress',
        'onHold' => 'On hold',
        'slipped' => 'Slipped (past date, not published)',
        'planned' => 'Planned (after today)',
        'cancelled' => 'Cancelled'
    };
    private static final Integer MAX_SERIES = 6;
    private static final String OTHER = '__other__';

    private static String timelineGroup(Ctx x) {
        Set<String> ok = new Set<String>{ 'status', 'tier', 'type', 'industry', 'geo' };
        String g = String.isBlank(x.f.timelineGroup) ? 'status' : x.f.timelineGroup;
        return ok.contains(g) ? g : 'status';
    }

    /** The stack segment(s) an act falls into. Multi-select Type puts an act under each of its types. */
    private static List<String> segmentKeys(Ctx x, Boolean isGreen, Boolean isRed, Boolean isOrange, Boolean ahead,
            Boolean byCreated, Date d, String tierValue, List<String> actTypes, String ind, String geo) {
        String g = timelineGroup(x);
        List<String> keys = new List<String>();
        if (g == 'status') {
            String k;
            if (isRed) k = 'cancelled';
            else if (isGreen) k = 'published';
            else if (ahead) k = 'planned';
            else if (isOrange) k = 'onHold';
            else if (!byCreated && d != null && d < x.todayDate) k = 'slipped';
            else k = 'inProgress';
            keys.add(k);
            x.seriesLabels.put(k, STATUS_SERIES_LABELS.get(k));
        } else if (g == 'tier') {
            String k = tierValue == null ? NONE : tierValue;
            keys.add(k);
            x.seriesLabels.put(k, tierValue == null ? 'No tier' : (x.tierLabels.containsKey(tierValue) ? x.tierLabels.get(tierValue) : tierValue));
        } else if (g == 'type') {
            if (actTypes.isEmpty()) {
                keys.add(NONE);
                x.seriesLabels.put(NONE, 'No type');
            }
            for (String t : actTypes) {
                keys.add(t);
                x.seriesLabels.put(t, x.typeLabels.containsKey(t) ? x.typeLabels.get(t) : t);
            }
        } else {
            String v = g == 'industry' ? ind : geo;
            String k = v == null ? NONE : v;
            keys.add(k);
            x.seriesLabels.put(k, v == null ? (g == 'industry' ? 'No industry' : 'No geo') : v);
        }
        return keys;
    }

    private static void finishTimeline(Ctx x, Map<String, LensGroup> months) {
        String g = timelineGroup(x);
        x.res.timelineGroup = g;

        // Series order: status in a fixed order; tier in picklist order; others by size, top 6 + Other.
        List<String> seriesOrder = new List<String>();
        if (g == 'status') {
            for (String k : STATUS_SERIES) if (x.seriesTotals.containsKey(k)) seriesOrder.add(k);
        } else if (g == 'tier') {
            for (String t : x.tierOrder) if (x.seriesTotals.containsKey(t)) seriesOrder.add(t);
            if (x.seriesTotals.containsKey(NONE)) seriesOrder.add(NONE);
        } else {
            List<CountSort> sorted = new List<CountSort>();
            for (String k : x.seriesTotals.keySet()) sorted.add(new CountSort(k, x.seriesTotals.get(k), k == NONE));
            sorted.sort();
            Boolean needOther = sorted.size() > MAX_SERIES;
            Set<String> keep = new Set<String>();
            for (Integer i = 0; i < sorted.size() && i < (needOther ? MAX_SERIES - 1 : MAX_SERIES); i++) {
                seriesOrder.add(sorted[i].key);
                keep.add(sorted[i].key);
            }
            if (needOther) {
                seriesOrder.add(OTHER);
                x.seriesLabels.put(OTHER, 'Other');
                for (LensGroup m : months.values()) {
                    for (String k : new List<String>(m.childMap.keySet())) {
                        if (keep.contains(k)) continue;
                        LensGroup src = m.childMap.remove(k);
                        LensGroup dst = bucket(m.childMap, OTHER, 'Other');
                        dst.count += src.count;
                        dst.published += src.published;
                        dst.open += src.open;
                        dst.accountIds.addAll(src.accountIds);
                    }
                }
            }
        }
        for (String k : seriesOrder) x.res.timelineSeries.add(new Option(x.seriesLabels.get(k), k));

        // Fill the gaps so every month between the first and last shows, even with no acts
        // (a month can still hold a target, an event or published work).
        String minKey;
        String maxKey;
        for (String k : months.keySet()) {
            if (k == NONE) continue;
            if (minKey == null || k < minKey) minKey = k;
            if (maxKey == null || k > maxKey) maxKey = k;
        }
        if (minKey != null) {
            Date walkMonth = keyToDate(minKey);
            Date lastMonth = keyToDate(maxKey);
            while (walkMonth <= lastMonth) {
                bucket(months, monthKey(walkMonth), monthLabel(walkMonth));
                walkMonth = walkMonth.addMonths(1);
            }
        }

        // Days to publish
        Decimal totalDays = 0;
        Integer totalCount = 0;
        for (String k : x.pubCount.keySet()) {
            totalDays += x.pubDays.get(k);
            totalCount += x.pubCount.get(k);
            LensGroup m = months.get(k);
            if (m != null) {
                m.publishedThisMonth = x.pubCount.get(k);
                m.avgDaysToPublish = (x.pubDays.get(k) / x.pubCount.get(k)).setScale(0);
            }
        }
        if (totalCount > 0) {
            x.res.avgDaysToPublish = (totalDays / totalCount).setScale(0);
            x.res.publishedMeasured = totalCount;
        }

        // Targets: programme-wide, so only shown when nothing narrows the acts.
        x.res.targetsApply = noNarrowingFilters(x);
        if (minKey != null) {
            Date fromDate = keyToDate(minKey);
            Date toDate = keyToDate(maxKey).addMonths(1).addDays(-1);
            loadTargets(x, months, fromDate, toDate);
            loadKeyDates(x, fromDate, toDate);
        }

        x.res.byMonth = finish(x, months, 'key');
        buildWorkload(x);
    }

    private static Boolean noNarrowingFilters(Ctx x) {
        Filters f = x.f;
        for (String v : new List<String>{ f.geo, f.industry, f.ownerId, f.submitterId, f.status, f.statusReason, f.source, f.quick, f.actType, f.tier }) {
            if (String.isNotBlank(v)) return false;
        }
        return true;
    }

    private static void loadTargets(Ctx x, Map<String, LensGroup> months, Date fromDate, Date toDate) {
        try {
            for (Advocacy_Target__c t : [SELECT Month__c, Target__c FROM Advocacy_Target__c
                    WHERE Month__c >= :fromDate AND Month__c <= :toDate WITH USER_MODE LIMIT 200]) {
                if (t.Month__c == null || t.Target__c == null) continue;
                x.res.hasTargets = true;
                LensGroup m = months.get(monthKey(t.Month__c));
                if (m != null) m.target = (m.target == null ? 0 : m.target) + t.Target__c.intValue();
            }
        } catch (Exception e) {
            x.res.warnings.add('Advocacy Targets could not be read, so targets are not shown.');
        }
    }

    private static void loadKeyDates(Ctx x, Date fromDate, Date toDate) {
        Map<String, String> kinds = new Map<String, String>{ 'fusion' => 'event', 'event' => 'event', 'launch' => 'launch', 'earnings' => 'earnings' };
        try {
            for (Advocacy_Key_Date__c k : [SELECT Id, Name, Date__c, Category__c, Description__c, Icon__c FROM Advocacy_Key_Date__c
                    WHERE Date__c >= :fromDate AND Date__c <= :toDate WITH USER_MODE ORDER BY Date__c LIMIT 100]) {
                KeyDate kd = new KeyDate();
                kd.key = 'kd-' + k.Id;
                kd.name = k.Name;
                kd.eventDate = k.Date__c;
                kd.categoryLabel = k.Category__c == null ? 'Other' : k.Category__c;
                kd.category = 'other';
                String lc = kd.categoryLabel.toLowerCase();
                for (String w : kinds.keySet()) if (lc.contains(w)) { kd.category = kinds.get(w); break; }
                kd.recordId = k.Id;
                kd.sourceLabel = 'Key date';
                kd.description = k.Description__c == null ? null : k.Description__c.abbreviate(400);
                kd.icon = String.isBlank(k.Icon__c) ? null : k.Icon__c.trim();
                x.res.keyDates.add(kd);
            }
        } catch (Exception e) {
            x.res.warnings.add('Advocacy Key Dates could not be read, so event pins are not shown.');
        }
        if (String.isNotBlank(x.c.campaignTypes) && Schema.SObjectType.Campaign.isAccessible()) {
            List<String> types = new List<String>();
            for (String t : x.c.campaignTypes.split(',')) if (String.isNotBlank(t)) types.add(t.trim());
            try {
                for (Campaign c : [SELECT Id, Name, StartDate, EndDate, Type, Status, Description FROM Campaign
                        WHERE Type IN :types AND StartDate >= :fromDate AND StartDate <= :toDate
                        WITH USER_MODE ORDER BY StartDate LIMIT 100]) {
                    KeyDate kd = new KeyDate();
                    kd.key = 'cmp-' + c.Id;
                    kd.name = c.Name;
                    kd.eventDate = c.StartDate;
                    kd.category = 'campaign';
                    kd.categoryLabel = c.Type == null ? 'Campaign' : c.Type;
                    kd.recordId = c.Id;
                    kd.sourceLabel = 'Campaign';
                    kd.endDate = c.EndDate;
                    kd.status = c.Status;
                    kd.description = c.Description == null ? null : c.Description.abbreviate(400);
                    x.res.keyDates.add(kd);
                }
            } catch (Exception e) {
                x.res.warnings.add('Campaigns could not be read, so campaign pins are not shown.');
            }
        }
    }

    private static void buildWorkload(Ctx x) {
        Date monthStart = Date.newInstance(x.todayDate.year(), x.todayDate.month(), 1);
        for (Integer i = 0; i < 6; i++) {
            Date m = monthStart.addMonths(i);
            x.res.workload.months.add(new Option(monthLabel(m), monthKey(m)));
        }
        List<CountSort> sorted = new List<CountSort>();
        for (String k : x.workCells.keySet()) {
            Integer total = 0;
            for (Integer n : x.workCells.get(k)) total += n;
            sorted.add(new CountSort(k, total, false));
        }
        sorted.sort();
        for (Integer i = 0; i < sorted.size() && i < 12; i++) {
            WorkloadRow row = new WorkloadRow();
            row.key = sorted[i].key;
            row.label = x.workLabels.get(row.key);
            row.isQueue = x.workQueues.contains(row.key);
            row.total = sorted[i].total;
            row.cells = x.workCells.get(row.key);
            x.res.workload.rows.add(row);
        }
    }

    private static Date keyToDate(String key) {
        List<String> parts = key.split('-');
        return Date.newInstance(Integer.valueOf(parts[0]), Integer.valueOf(parts[1]), 1);
    }

    private static String monthLabel(Date d) {
        return d == null ? 'No date' : Datetime.newInstance(d.year(), d.month(), 1).format('MMM yyyy');
    }

    private static String monthKey(Date d) {
        return d == null ? NONE : String.valueOf(d.year()) + '-' + String.valueOf(d.month()).leftPad(2, '0');
    }

    private static LensGroup bucket(Map<String, LensGroup> m, String key, String label) {
        LensGroup g = m.get(key);
        if (g == null) {
            g = new LensGroup();
            g.key = key;
            g.label = label;
            m.put(key, g);
        }
        return g;
    }

    private static void tally(LensGroup g, Id accId, Boolean isGreen, Boolean isOpen) {
        g.count++;
        if (isGreen) g.published++;
        if (isOpen) g.open++;
        if (accId != null) g.accountIds.add(accId);
    }

    /** Totals money once per account, sorts, and recurses into children. sortBy: count, key or none. */
    private static List<LensGroup> finish(Ctx x, Map<String, LensGroup> m, String sortBy) {
        List<LensGroup> out = new List<LensGroup>();
        for (LensGroup g : m.values()) {
            g.accountCount = g.accountIds.size();
            for (Id a : g.accountIds) {
                g.iarr += x.accIarr.containsKey(a) ? x.accIarr.get(a) : 0;
                g.billedIarr += x.accBilled.containsKey(a) ? x.accBilled.get(a) : 0;
            }
            g.children = finish(x, g.childMap, 'count');
            out.add(g);
        }
        if (sortBy == 'none') return out;
        List<GroupSort> s = new List<GroupSort>();
        for (LensGroup g : out) s.add(new GroupSort(g, sortBy));
        s.sort();
        List<LensGroup> sorted = new List<LensGroup>();
        for (GroupSort gs : s) sorted.add(gs.g);
        return sorted;
    }

    private class GroupSort implements Comparable {
        LensGroup g;
        String mode;
        public GroupSort(LensGroup g, String mode) {
            this.g = g;
            this.mode = mode;
        }
        public Integer compareTo(Object other) {
            LensGroup o = ((GroupSort) other).g;
            // "none" groups (no geo, no submitter…) always last
            if (g.key == NONE && o.key != NONE) return 1;
            if (o.key == NONE && g.key != NONE) return -1;
            if (mode == 'key') return g.key < o.key ? -1 : (g.key > o.key ? 1 : 0);
            if (g.count != o.count) return g.count > o.count ? -1 : 1;
            return g.label < o.label ? -1 : (g.label > o.label ? 1 : 0);
        }
    }

    private static ActRow toRow(Ctx x, SObject r, Date d, String actType, String status, SObject acc, String contactName) {
        ActRow row = new ActRow();
        row.id = r.Id;
        row.name = (String) r.get('Name');
        row.actType = actType;
        row.status = status;
        row.statusReason = x.reasonF == null ? null : text(r.get(x.reasonF));
        row.actDate = d;
        row.accountId = (Id) r.get('Account__c');
        row.accountName = acc == null ? null : (String) acc.get('Name');
        if (acc != null) {
            if (x.hasGeo) row.geo = text(acc.get('GEO__c'));
            if (x.hasIndustry) row.industry = text(acc.get('Industry'));
            if (x.hasIarr) row.iarr = (Decimal) acc.get('iARR__c');
            if (x.hasBilled) row.billedIarr = (Decimal) acc.get('Billed_iARR__c');
        }
        if (x.hasOwner) {
            row.ownerName = ownerName(r);
            row.ownerIsQueue = 'Queue'.equals(ownerType(r));
        }
        if (x.submitterF != null) {
            Object sv = r.get(x.submitterF);
            if (sv != null && x.submitterRel != null) {
                SObject s = r.getSObject(x.submitterRel);
                row.submitterName = s == null ? null : (String) s.get('Name');
            } else {
                row.submitterName = text(sv);
            }
        }
        row.contactName = contactName;
        row.source = x.sourceF == null ? null : text(r.get(x.sourceF));
        if (x.tierF != null) {
            String tv = text(r.get(x.tierF));
            row.tier = tv == null ? null : (x.tierLabels.containsKey(tv) ? x.tierLabels.get(tv) : tv);
        }
        return row;
    }


    // ------------------------------------------------------------ queue: when did each act go into its queue?

    private static void queueActions(Ctx x, List<QueueCandidate> queued, List<ActionItem> warnings, List<ActionItem> plans) {
        if (queued.isEmpty()) return;
        // Soonest first, undated last, so the cap keeps the most urgent.
        List<QueueCandidate> sorted = sortQueue(queued);
        if (sorted.size() > 500) {
            List<QueueCandidate> top = new List<QueueCandidate>();
            for (Integer i = 0; i < 500; i++) top.add(sorted[i]);
            sorted = top;
        }
        Set<Id> ids = new Set<Id>();
        for (QueueCandidate q : sorted) ids.add(q.recordId);
        Map<Id, Datetime> entered = enteredQueue(ids);

        for (QueueCandidate q : sorted) {
            Boolean fromHistory = entered.containsKey(q.recordId);
            Date since = (fromHistory ? entered.get(q.recordId) : q.created).date();
            Integer waiting = Math.max(0, since.daysBetween(x.todayDate));
            String waitText = 'In the queue for ' + plural(waiting, 'day') + ' (since ' + since.format() + ').';
            String title = 'Unassigned in ' + q.queueName + ': ' + q.label;
            if (q.actDate == null) {
                if (waiting > QUEUE_AGE_DAYS) {
                    warnings.add(withOpen(action(q.recordId, 'queue', 'high', false, title,
                        waitText + ' No act date yet.', 'assign', 'Assign to me')));
                } else {
                    plans.add(withOpen(action(q.recordId, 'planOwner', 'low', true, 'New in ' + q.queueName + ': ' + q.label,
                        waitText + ' No act date yet. Assign an owner to get it started.', 'assign', 'Assign to me')));
                }
                continue;
            }
            Integer until = x.todayDate.daysBetween(q.actDate);
            if (until <= QUEUE_WARN_DAYS) {
                String whenText = until < 0 ? plural(-until, 'day') + ' ago' : until == 0 ? 'today' : 'in ' + plural(until, 'day');
                warnings.add(withOpen(action(q.recordId, 'queue', 'high', false, title,
                    waitText + ' Act date ' + q.actDate.format() + ', ' + whenText + '.', 'assign', 'Assign to me')));
            } else {
                Date assignBy = q.actDate.addDays(-QUEUE_WARN_DAYS);
                plans.add(withOpen(action(q.recordId, 'planOwner', 'low', true, 'Plan an owner: ' + q.label,
                    'In ' + q.queueName + ', planned for ' + q.actDate.format() + ' (' + inWeeks(until) + '). Assign someone by ' +
                    assignBy.format() + ' to leave time for consent.', 'assign', 'Assign to me')));
            }
        }
    }

    /**
     * When each act last changed owner, from Owner field history. The act's current owner is a queue,
     * so the last change is when it went into that queue. No history row (never moved, or history
     * not tracked) means it has been there since it was created.
     */
    private static Map<Id, Datetime> enteredQueue(Set<Id> ids) {
        Map<Id, Datetime> result = new Map<Id, Datetime>();
        if (ids.isEmpty()) return result;
        try {
            for (SObject h : Database.queryWithBinds(
                    'SELECT ParentId, CreatedDate FROM Act_of_Advocacy__History WHERE Field = \'Owner\' AND ParentId IN :ids ORDER BY CreatedDate DESC LIMIT 5000',
                    new Map<String, Object>{ 'ids' => ids }, AccessLevel.USER_MODE)) {
                Id p = (Id) h.get('ParentId');
                if (!result.containsKey(p)) result.put(p, (Datetime) h.get('CreatedDate'));
            }
        } catch (Exception e) {
            // History not tracked or not visible: fall back to the created date.
            System.debug(LoggingLevel.FINE, 'Owner history unavailable: ' + e.getMessage());
        }
        return result;
    }

    private static List<QueueCandidate> sortQueue(List<QueueCandidate> items) {
        List<QueueCandidate> dated = new List<QueueCandidate>();
        List<QueueCandidate> undated = new List<QueueCandidate>();
        for (QueueCandidate q : items) {
            if (q.actDate == null) undated.add(q);
            else dated.add(q);
        }
        // Insertion sort by act date: lists here are small (open acts in queues).
        for (Integer i = 1; i < dated.size(); i++) {
            QueueCandidate cur = dated[i];
            Integer j = i - 1;
            while (j >= 0 && dated[j].actDate > cur.actDate) {
                dated[j + 1] = dated[j];
                j--;
            }
            dated[j + 1] = cur;
        }
        dated.addAll(undated);
        return dated;
    }

    private static String inWeeks(Integer days) {
        if (days < 21) return 'in ' + plural(days, 'day');
        if (days < 70) return 'in ' + plural(Math.round(days / 7.0), 'week');
        return 'in ' + plural(Math.round(days / 30.4), 'month');
    }

    private static String plural(Integer n, String word) {
        return n + ' ' + word + (n == 1 ? '' : 's');
    }

    private static ActionItem withOpen(ActionItem a) {
        a.secondaryLabel = 'Open';
        return a;
    }

    // ------------------------------------------------------------ tier suggestions

    /** Scores an untiered act: hero industry (2), contact seniority from Title (up to 3), account iARR (up to 3). */
    private static ActionItem tierSuggestion(Ctx x, Id recordId, String label, SObject acc, String contactTitle) {
        List<Reason> reasons = new List<Reason>();
        Integer score = 0;

        String ind = x.hasIndustry && acc != null ? text(acc.get('Industry')) : null;
        if (ind == null) {
            reasons.add(new Reason('No industry on the account', false, null));
        } else if (heroSet(x).contains(ind.toLowerCase())) {
            score += 2;
            reasons.add(new Reason('Hero industry: ' + ind, true, null));
        } else {
            reasons.add(new Reason('Not a hero industry', false, null));
        }

        Integer level = titleLevel(contactTitle);
        score += level;
        if (String.isBlank(contactTitle)) {
            reasons.add(new Reason(x.hasTitle ? 'No contact title' : 'No contact', false, null));
        } else {
            reasons.add(new Reason('Contact: ' + contactTitle.abbreviate(60), level > 0, null));
        }

        Decimal iarr = x.hasIarr && acc != null ? (Decimal) acc.get('iARR__c') : null;
        Integer iarrPoints = iarrPoints(x, iarr);
        score += iarrPoints;
        if (x.hasIarr) {
            reasons.add(iarr == null ? new Reason('No iARR', false, null) : new Reason('iARR', iarrPoints > 0, iarr));
        }

        Integer index = score >= TIER1_MIN ? 0 : score >= TIER2_MIN ? 1 : 2;
        index = Math.min(index, x.tierOrder.size() - 1);
        String value = x.tierOrder[index];
        String tierLabel = x.tierLabels.containsKey(value) ? x.tierLabels.get(value) : value;

        ActionItem a = action(recordId, 'tier', 'low', true, 'Set a Tier: ' + label,
            'Suggested ' + tierLabel + ' (score ' + score + ' of ' + TIER_MAX_SCORE + ').', 'setTier', 'Set ' + tierLabel);
        a.setValue = value;
        a.score = score;
        a.reasons = reasons;
        a.secondaryLabel = 'Open';
        return a;
    }

    /** Seniority from a job title: 3 C-level, 2 VP / Head of, 1 Director, 0 otherwise. Shared with the fatigue suggestions. */
    public static Integer titleLevel(String title) {
        if (String.isBlank(title)) return 0;
        // "Vice President" contains "President", so VP is checked before C-level.
        if (VP_LEVEL.matcher(title).matches()) return 2;
        if (C_LEVEL.matcher(title).matches()) return 3;
        if (DIRECTOR_LEVEL.matcher(title).matches()) return 1;
        return 0;
    }

    private static Integer iarrPoints(Ctx x, Decimal iarr) {
        if (iarr == null) return 0;
        Decimal high = x.c != null && x.c.tierIarrHigh != null ? x.c.tierIarrHigh : 1000000;
        Decimal mid = x.c != null && x.c.tierIarrMid != null ? x.c.tierIarrMid : 250000;
        Decimal low = x.c != null && x.c.tierIarrLow != null ? x.c.tierIarrLow : 50000;
        if (iarr >= high) return 3;
        if (iarr >= mid) return 2;
        if (iarr >= low) return 1;
        return 0;
    }

    private static Set<String> heroSet(Ctx x) {
        if (x.heroLower != null) return x.heroLower;
        x.heroLower = new Set<String>();
        if (x.c != null && String.isNotBlank(x.c.heroIndustries)) {
            for (String h : x.c.heroIndustries.split(',')) {
                if (String.isNotBlank(h)) x.heroLower.add(h.trim().toLowerCase());
            }
        }
        return x.heroLower;
    }

    private static void sortByScore(List<ActionItem> items) {
        for (Integer i = 1; i < items.size(); i++) {
            ActionItem cur = items[i];
            Integer j = i - 1;
            while (j >= 0 && items[j].score < cur.score) {
                items[j + 1] = items[j];
                j--;
            }
            items[j + 1] = cur;
        }
    }

    private static ActionItem action(Id recordId, String kind, String severity, Boolean suggestion, String title, String detail, String actionType, String actionLabel) {
        ActionItem a = new ActionItem();
        a.key = kind + '-' + (recordId == null ? String.valueOf(Crypto.getRandomInteger()) : String.valueOf(recordId));
        a.kind = kind;
        a.severity = severity;
        a.isSuggestion = suggestion;
        a.title = title;
        a.detail = detail;
        a.recordId = recordId;
        a.actionType = actionType;
        a.actionLabel = actionLabel;
        return a;
    }

    private static List<ActionItem> cap(List<ActionItem> items, Integer n) {
        List<ActionItem> out = new List<ActionItem>();
        for (Integer i = 0; i < items.size() && i < n; i++) out.add(items[i]);
        return out;
    }

    private static String actLabel(SObject r, String actType, SObject acc) {
        String acct = acc == null ? null : (String) acc.get('Name');
        String what = actType == null ? (String) r.get('Name') : actType;
        return acct == null ? what : acct + ' · ' + what;
    }

    private static String ownerName(SObject r) {
        SObject o = r.getSObject('Owner');
        return o == null ? 'Unknown owner' : (String) o.get('Name');
    }

    private static String ownerType(SObject r) {
        SObject o = r.getSObject('Owner');
        return o == null ? null : (String) o.get('Type');
    }

    private static String firstStatus(Ctx x) {
        return x.statusOrder.isEmpty() ? null : x.statusOrder[0];
    }

    private static String consentState(String value) {
        if (String.isBlank(value)) return null;
        String v = value.trim().toLowerCase();
        for (String w : new List<String>{ 'false', 'no', 'not given', 'declined', 'denied', 'refused', 'withdrawn', 'revoked', 'none' }) {
            if (v == w || v.startsWith(w + ' ')) return 'no';
        }
        for (String w : new List<String>{ 'true', 'yes', 'given', 'granted', 'approved', 'received', 'signed', 'full', 'all' }) {
            if (v == w || v.startsWith(w + ' ')) return 'yes';
        }
        return 'pending';
    }


    // ------------------------------------------------------------ reading the picklists

    private static final Set<String> GREEN_WORDS = new Set<String>{ 'published', 'publish', 'active', 'complete', 'completed', 'live', 'done', 'delivered' };
    private static final Set<String> RED_WORDS = new Set<String>{ 'cancelled', 'canceled', 'cancel', 'declined', 'rejected', 'withdrawn', 'lost' };
    private static final Set<String> ORANGE_WORDS = new Set<String>{ 'hold', 'pending', 'review', 'waiting', 'wait', 'approval', 'legal', 'blocked', 'paused' };
    private static final Set<String> STORY_WORDS = new Set<String>{ 'case', 'story', 'stories', 'video', 'testimonial', 'blog', 'article' };

    /** Whole words of a value, lower case: "Published/Active" -> published, active. */
    private static Set<String> words(String value) {
        Set<String> out = new Set<String>();
        if (value == null) return out;
        for (String w : value.toLowerCase().split('[^a-z]+')) {
            if (String.isNotBlank(w)) out.add(w);
        }
        return out;
    }

    private static Boolean hasAny(Set<String> a, Set<String> b) {
        for (String w : a) {
            if (b.contains(w)) return true;
        }
        return false;
    }

    /**
     * Colours come from the Status__c picklist itself: "Published/Active" is green, "Cancelled" red,
     * anything on hold or waiting orange. A setting, if filled in, lists exact values and replaces the guess.
     */
    private static void resolveStatusColours(Ctx x) {
        Set<String> greenSet = exactSet(x.c.greenStatuses);
        Set<String> redSet = exactSet(x.c.redStatuses);
        Set<String> orangeSet = exactSet(x.c.orangeStatuses);
        x.green = new Set<String>();
        x.red = new Set<String>();
        x.orange = new Set<String>();
        for (String v : x.statusOrder) {
            String lv = v.toLowerCase();
            Set<String> w = words(v);
            String colour = 'default';
            if (redSet != null ? redSet.contains(lv) : hasAny(w, RED_WORDS)) colour = 'red';
            else if (greenSet != null ? greenSet.contains(lv) : hasAny(w, GREEN_WORDS)) colour = 'green';
            else if (orangeSet != null ? orangeSet.contains(lv) : hasAny(w, ORANGE_WORDS)) colour = 'orange';
            if (colour == 'red') x.red.add(lv);
            if (colour == 'green') x.green.add(lv);
            if (colour == 'orange') x.orange.add(lv);
            x.res.statusColours.put(v, colour);
        }
    }

    /** Story types come from the Type__c picklist: values that read like a story (case study, video, blog…). */
    private static void resolveStoryTypes(Ctx x) {
        x.storyWords = new List<String>();
        Set<String> chosen = exactSet(x.c.storyTypes);
        for (String v : x.typeValues) {
            if (chosen != null ? chosen.contains(v.toLowerCase()) : hasAny(words(v), STORY_WORDS)) {
                x.storyWords.add(v.toLowerCase());
                x.res.storyTypes.add(v);
            }
        }
    }

    /** null when the setting is blank (meaning: work it out from the picklist). */
    private static Set<String> exactSet(String text) {
        if (String.isBlank(text)) return null;
        Set<String> out = new Set<String>();
        for (String s : text.split(',')) {
            if (String.isNotBlank(s)) out.add(s.trim().toLowerCase());
        }
        return out;
    }

    /** Type__c value(s): one for a picklist, several for a multi-select. */
    private static List<String> splitTypes(String value) {
        List<String> out = new List<String>();
        if (String.isBlank(value)) return out;
        for (String t : value.split(';')) {
            if (String.isNotBlank(t)) out.add(t.trim());
        }
        return out;
    }


    private static String optional(Ctx x, Map<String, Schema.SObjectField> fm, String apiName, String label) {
        if (String.isBlank(apiName)) return null;
        Schema.SObjectField f = fm.get(apiName.trim().toLowerCase());
        if (f == null) {
            x.res.warnings.add(label + ' was not found, so the parts that use it are hidden.');
            return null;
        }
        if (!f.getDescribe().isAccessible()) {
            x.res.warnings.add(label + ' is not visible to you, so the parts that use it are hidden.');
            return null;
        }
        return f.getDescribe().getName();
    }

    private static Boolean readable(Map<String, Schema.SObjectField> fm, String apiName) {
        Schema.SObjectField f = fm.get(apiName.toLowerCase());
        return f != null && f.getDescribe().isAccessible();
    }

    private static void addField(List<String> fields, String f) {
        if (f != null && !fields.contains(f)) fields.add(f);
    }

    private static void addCondition(List<String> conds, Map<String, Object> binds, String field, String value, String bindName) {
        if (field == null || String.isBlank(value)) return;
        if (value == NONE) {
            conds.add(field + ' = null');
        } else {
            conds.add(field + ' = :' + bindName);
            binds.put(bindName, value);
        }
    }

    /** Owner filter: a user or queue Id, 'me', 'myqueues' or 'queues'. */
    private static void addOwnerCondition(Ctx x, List<String> conds, Map<String, Object> binds) {
        String v = x.f.ownerId;
        if (!x.hasOwner || String.isBlank(v)) return;
        if (v == 'me') {
            conds.add('OwnerId = :ownerId');
            binds.put('ownerId', UserInfo.getUserId());
        } else if (v == 'queues') {
            conds.add('Owner.Type = \'Queue\'');
        } else if (v == 'myqueues') {
            Set<Id> queueIds = myQueueIds();
            conds.add('OwnerId IN :ownerIds');
            binds.put('ownerIds', queueIds);
        } else {
            addIdCondition(conds, binds, 'OwnerId', v, 'ownerId');
        }
    }

    /** Queues the running user is a direct member of. */
    @TestVisible
    private static Set<Id> myQueueIds() {
        Set<Id> ids = new Set<Id>();
        for (GroupMember m : [SELECT GroupId FROM GroupMember WHERE UserOrGroupId = :UserInfo.getUserId() AND Group.Type = 'Queue']) {
            ids.add(m.GroupId);
        }
        return ids;
    }

    private static void addIdCondition(List<String> conds, Map<String, Object> binds, String field, String value, String bindName) {
        if (field == null || String.isBlank(value)) return;
        try {
            binds.put(bindName, Id.valueOf(value));
            conds.add(field + ' = :' + bindName);
        } catch (Exception e) {
            // not an Id: ignore the filter
        }
    }

    private static Date asDate(Object v, Boolean isDatetime) {
        if (v == null) return null;
        return isDatetime ? ((Datetime) v).date() : (Date) v;
    }

    private static String text(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static Decimal nz(Decimal d) {
        return d == null ? 0 : d;
    }

    private static String money(Decimal d) {
        if (d == null) return '0';
        if (d >= 1000000) return (d / 1000000).setScale(1) + 'M';
        if (d >= 1000) return (d / 1000).setScale(0) + 'K';
        return String.valueOf(d.setScale(0));
    }

    private static AuraHandledException err(String message) {
        AuraHandledException e = new AuraHandledException(message);
        e.setMessage(message);
        return e;
    }
}
