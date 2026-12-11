import { LightningElement, api, wire } from 'lwc';
import { getRecord, getFieldValue, getFieldDisplayValue, updateRecord } from 'lightning/uiRecordApi';
import { getObjectInfo, getPicklistValuesByRecordType } from 'lightning/uiObjectInfoApi';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import ACT_OBJECT from '@salesforce/schema/Act_of_Advocacy__c';
import STATUS_FIELD from '@salesforce/schema/Act_of_Advocacy__c.Status__c';
import REASON_FIELD from '@salesforce/schema/Act_of_Advocacy__c.Status_Reason__c';
import { consentView, statusColour, statusStage, suggestNextSteps } from 'c/advocacyNextSteps';
import getFatigue from '@salesforce/apex/AdvocacyContactFatigueController.getFatigue';
import LOCALE from '@salesforce/i18n/locale';

const OBJ = 'Act_of_Advocacy__c';
const STATUS = 'Status__c';
const REASON = 'Status_Reason__c';
const MAX_STEPS = 5;

function toList(text) {
    return (text || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
}

// Names for phases built automatically from status colours (when the Phases setting is blank).
const AUTO_PHASE_NAMES = { default: 'In progress', orange: 'On hold', green: 'Published', red: 'Closed' };

/**
 * Parses the Phases setting, e.g.
 *   "Plan: Proposed | Prepare: In Progress, In Legal Review | Live: Published, Active | Closed: Cancelled"
 * Phases are separated by | or new lines; a phase without ":" is a single status shown on its own.
 */
function parsePhases(text) {
    return String(text || '')
        .split(/\||\n/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            if (colon < 0) return { name: part, members: [part] };
            return {
                name: part.slice(0, colon).trim(),
                members: part
                    .slice(colon + 1)
                    .split(',')
                    .map((m) => m.trim())
                    .filter(Boolean)
            };
        })
        .filter((p) => p.name && p.members.length);
}

function textOrNull(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function errorText(error) {
    if (!error) return 'Unknown error';
    const body = error.body;
    if (body) {
        if (body.output && body.output.errors && body.output.errors.length) {
            return body.output.errors.map((e) => e.message).join(' ');
        }
        if (body.output && body.output.fieldErrors) {
            const msgs = Object.values(body.output.fieldErrors).flat().map((e) => e.message);
            if (msgs.length) return msgs.join(' ');
        }
        if (body.message) return body.message;
    }
    return error.message || 'Unknown error';
}

export default class AdvocacyStatusPath extends LightningElement {
    @api recordId;

    // Colours: blank (the default) = read from the Status__c values, e.g. "Published/Active" green,
    // "Cancelled" red, "On Hold" orange. Fill in exact values only to override.
    @api greenStatuses;
    @api orangeStatuses;
    @api redStatuses;
    /** Blank = red (cancelled) statuses need a reason. */
    @api reasonRequiredStatuses;
    /** How statuses are grouped into phases on the path (see parsePhases). Blank = one step per status. */
    @api phases;

    // fields used for Suggested Next Steps (all optional; missing fields are ignored)
    @api descriptionField = 'Description__c';
    @api typeField = 'Type__c';
    @api dateField = 'Date__c';
    @api consentField = 'Consent__c';
    @api urlField = 'Content_URL__c';
    // Contact fatigue: same rule as the Command Centre (3 acts in 6 months by default)
    @api hideFatigue = false;
    @api fatigueMonths = 6;
    @api fatigueThreshold = 3;

    fatigue;
    _fatigueKey;
    reassignTo;
    choosingContact = false;
    resetConsent = true;
    addNote = true;
    reassigning = false;

    selectedValue;      // status the user picked (not saved yet)
    selectedPhaseIndex; // phase the user opened (null = the current phase)
    editing = false;    // reason editor open
    pendingStatus;      // status about to be saved
    pendingReason;
    saving = false;

    // horizontal navigation
    hasOverflow = false;
    canScrollLeft = false;
    canScrollRight = false;
    _scrolledTo;
    _resizeObserver;
    _observing = false;

    // Set in connectedCallback, once the App Builder settings are known. A plain field
    // (not a getter) so the wire below reacts to it reliably.
    optionalFieldList;

    /** Optional fields: a wrong or missing API name is simply not returned. */
    buildOptionalFields() {
        const names = [this.descriptionField, this.typeField, this.dateField, this.consentField, this.urlField]
            .map(textOrNull)
            .filter(Boolean)
            .map((f) => `${OBJ}.${f}`);
        names.push(`${OBJ}.Contact__c`, `${OBJ}.Contact__r.Name`);
        return names;
    }

    @wire(getRecord, { recordId: '$recordId', fields: [STATUS_FIELD, REASON_FIELD], optionalFields: '$optionalFieldList' })
    record;

    @wire(getObjectInfo, { objectApiName: ACT_OBJECT })
    objectInfo;

    @wire(getPicklistValuesByRecordType, { objectApiName: ACT_OBJECT, recordTypeId: '$recordTypeId' })
    picklists;

    get recordTypeId() {
        const rec = this.record && this.record.data;
        if (rec && rec.recordTypeId) return rec.recordTypeId;
        const info = this.objectInfo && this.objectInfo.data;
        return info ? info.defaultRecordTypeId : undefined;
    }

    // ---------- values ----------

    raw(field) {
        const rec = this.record && this.record.data;
        const name = textOrNull(field);
        if (!rec || !name || !rec.fields[name]) return null;
        return rec.fields[name].value;
    }

    get contactName() {
        const rec = this.record && this.record.data;
        const rel = rec && rec.fields.Contact__r && rec.fields.Contact__r.value;
        return rel && rel.fields && rel.fields.Name ? rel.fields.Name.value : null;
    }

    get currentStatus() {
        return this.record && this.record.data ? getFieldValue(this.record.data, STATUS_FIELD) : null;
    }

    get currentStatusLabel() {
        if (!this.record || !this.record.data) return '';
        return getFieldDisplayValue(this.record.data, STATUS_FIELD) || this.currentStatus || 'None';
    }

    get currentReasonLabel() {
        if (!this.record || !this.record.data) return '';
        return getFieldDisplayValue(this.record.data, REASON_FIELD) || getFieldValue(this.record.data, REASON_FIELD) || '—';
    }

    fieldInfo(name) {
        const info = this.objectInfo && this.objectInfo.data;
        return info && info.fields ? info.fields[name] : null;
    }

    get statusFieldLabel() {
        const f = this.fieldInfo(STATUS);
        return f ? f.label : 'Status';
    }

    get reasonFieldLabel() {
        const f = this.fieldInfo(REASON);
        return f ? f.label : 'Status Reason';
    }

    get canEdit() {
        const f = this.fieldInfo(STATUS);
        return !!(f && f.updateable);
    }

    get picklistValues() {
        return this.picklists && this.picklists.data && this.picklists.data.picklistFieldValues;
    }

    get statusValues() {
        const pv = this.picklistValues;
        return pv && pv[STATUS] ? pv[STATUS].values : [];
    }

    get reasonIsPicklist() {
        const pv = this.picklistValues;
        return !!(pv && pv[REASON]);
    }

    get isDependentReason() {
        const pv = this.picklistValues;
        const reason = pv && pv[REASON];
        return !!(reason && reason.controllerValues && Object.keys(reason.controllerValues).length);
    }

    /** Reason options valid for a status, respecting a field dependency if there is one. */
    reasonOptionsFor(status) {
        const pv = this.picklistValues;
        const reason = pv && pv[REASON];
        if (!reason) return [];
        const controllers = reason.controllerValues || {};
        const index = controllers[status];
        const dependent = Object.keys(controllers).length > 0;
        return reason.values
            .filter((v) => !dependent || (index !== undefined && v.validFor.includes(index)))
            .map((v) => ({ label: v.label, value: v.value }));
    }

    inList(list, value) {
        return toList(list).includes((value || '').toLowerCase());
    }

    /** From the Status__c value itself, unless the colour settings list exact values. */
    colourOf(value) {
        return statusColour(value, { green: this.greenStatuses, orange: this.orangeStatuses, red: this.redStatuses });
    }

    needsReason(value) {
        if (textOrNull(this.reasonRequiredStatuses)) return this.inList(this.reasonRequiredStatuses, value);
        return this.colourOf(value) === 'red';
    }

    /** A reason is asked for if the status requires one, or if the dependent reason list has options for it. */
    asksForReason(value) {
        return this.needsReason(value) || (this.isDependentReason && this.reasonOptionsFor(value).length > 0);
    }

    // ---------- card ----------

    get statusColour() {
        return this.colourOf(this.currentStatus);
    }

    get cardClass() {
        return `slds-card path-card path-card_${this.statusColour}`;
    }

    get editIconVariant() {
        return 'bare';
    }

    get isLoading() {
        return !this.record || (!this.record.data && !this.record.error) || !this.picklists || !this.picklists.data;
    }

    get loadError() {
        const err = (this.record && this.record.error) || (this.picklists && this.picklists.error) || (this.objectInfo && this.objectInfo.error);
        return err ? errorText(err) : null;
    }

    // ---------- path ----------

    /**
     * Phases built from the setting. Statuses the setting leaves out get a phase of their own,
     * placed after the phase of the status before them in the picklist, so nothing disappears.
     */
    get phaseModel() {
        const values = this.statusValues;
        const lookup = new Map();
        values.forEach((v) => {
            lookup.set(v.value.toLowerCase(), v);
            lookup.set(String(v.label).toLowerCase(), v);
        });
        const placed = new Set();
        const unknown = [];
        const phases = [];
        if (!textOrNull(this.phases)) {
            // No Phases setting: group statuses by colour, in picklist order.
            const byColour = new Map();
            values.forEach((v) => {
                const colour = this.colourOf(v.value);
                if (!byColour.has(colour)) {
                    const phase = { colour, statuses: [] };
                    byColour.set(colour, phase);
                    phases.push(phase);
                }
                byColour.get(colour).statuses.push(v);
            });
            phases.forEach((p) => {
                p.name = p.statuses.length === 1 ? p.statuses[0].label : AUTO_PHASE_NAMES[p.colour];
            });
            return { phases, unknown };
        }
        parsePhases(this.phases).forEach((def) => {
            const statuses = [];
            def.members.forEach((m) => {
                const v = lookup.get(m.toLowerCase());
                if (!v) unknown.push(m);
                else if (!placed.has(v.value)) {
                    placed.add(v.value);
                    statuses.push(v);
                }
            });
            if (statuses.length) phases.push({ name: def.name, statuses });
        });
        const order = new Map(values.map((v, i) => [v.value, i]));
        phases.forEach((p) => p.statuses.sort((x, y) => order.get(x.value) - order.get(y.value)));
        values.forEach((v, i) => {
            if (placed.has(v.value)) return;
            let at = 0;
            for (let j = i - 1; j >= 0; j--) {
                const prev = values[j].value;
                const idx = phases.findIndex((p) => p.statuses.some((st) => st.value === prev));
                if (idx > -1) {
                    at = idx + 1;
                    break;
                }
            }
            phases.splice(at, 0, { name: v.label, statuses: [v] });
            placed.add(v.value);
        });
        return { phases, unknown };
    }

    get phaseWarning() {
        const unknown = this.phaseModel.unknown;
        if (!unknown.length) return null;
        return `Phases setting: ${unknown.map((u) => `“${u}”`).join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not a Status value.`;
    }

    phaseIndexOf(value) {
        return this.phaseModel.phases.findIndex((p) => p.statuses.some((st) => st.value === value));
    }

    get currentPhaseIndex() {
        return this.phaseIndexOf(this.currentStatus);
    }

    get shownPhaseIndex() {
        if (this.selectedPhaseIndex !== null && this.selectedPhaseIndex !== undefined) return this.selectedPhaseIndex;
        if (this.selectedValue) return this.phaseIndexOf(this.selectedValue);
        return this.currentPhaseIndex;
    }

    get steps() {
        const { phases } = this.phaseModel;
        const currentIndex = this.currentPhaseIndex;
        const colour = this.colourOf(this.currentStatus);
        const shown = this.shownPhaseIndex;
        return phases.map((phase, i) => {
            let state = 'slds-is-incomplete';
            let assistive = '';
            if (i === currentIndex) {
                if (colour === 'green') {
                    state = 'slds-is-current slds-is-won';
                    assistive = 'Current phase, complete';
                } else if (colour === 'red') {
                    state = 'slds-is-current slds-is-lost';
                    assistive = 'Current phase, cancelled';
                } else if (colour === 'orange') {
                    state = 'slds-is-current is-orange';
                    assistive = 'Current phase, needs attention';
                } else {
                    state = 'slds-is-current';
                    assistive = 'Current phase';
                }
            } else if (currentIndex > -1 && i < currentIndex && colour !== 'red') {
                state = 'slds-is-complete';
                assistive = 'Complete';
            }
            const isShown = i === shown;
            const names = phase.statuses.map((st) => st.label).join(', ');
            return {
                key: `phase-${i}`,
                index: String(i),
                label: phase.name,
                tooltip: phase.statuses.length > 1 || phase.name !== names ? `${phase.name}: ${names}` : phase.name,
                itemClass: `slds-path__item ${state}${isShown && i !== currentIndex ? ' slds-is-active' : ''}`,
                ariaSelected: isShown ? 'true' : 'false',
                tabIndex: isShown ? '0' : '-1',
                assistive,
                showCheck: state.includes('slds-is-complete') || state.includes('slds-is-won'),
                showCross: state.includes('slds-is-lost')
            };
        });
    }

    /** Status chips for the phase being shown (only when it holds more than one status). */
    get chips() {
        const phase = this.phaseModel.phases[this.shownPhaseIndex];
        if (!phase || phase.statuses.length < 2) return [];
        const order = this.statusValues.map((v) => v.value);
        const currentPos = order.indexOf(this.currentStatus);
        const colour = this.colourOf(this.currentStatus);
        return phase.statuses.map((st) => {
            const isCurrent = st.value === this.currentStatus;
            const isDone = !isCurrent && currentPos > -1 && order.indexOf(st.value) < currentPos && colour !== 'red';
            const isPicked = !isCurrent && st.value === this.selectedValue;
            let cls = 'chip';
            if (isCurrent) cls += ` chip_current chip_${colour}`;
            else if (isDone) cls += ' chip_done';
            if (isPicked) cls += ' chip_picked';
            return {
                key: st.value,
                value: st.value,
                label: st.label,
                className: cls,
                pressed: isCurrent || isPicked ? 'true' : 'false',
                assistive: isCurrent ? ' (current status)' : isDone ? ' (done)' : '',
                showCheck: isDone
            };
        });
    }

    get hasChips() {
        return this.chips.length > 0;
    }

    get shownPhaseName() {
        const phase = this.phaseModel.phases[this.shownPhaseIndex];
        return phase ? phase.name : '';
    }

    get showChipHint() {
        return this.hasChips && this.canEdit && !this.editing && !this.selectedValue && this.shownPhaseIndex !== this.currentPhaseIndex;
    }

    get selectedIsCurrent() {
        return !this.selectedValue || this.selectedValue === this.currentStatus;
    }

    /** Next status after the current one that isn't red, for "Mark Status as Complete". */
    get nextStatus() {
        const values = this.statusValues.map((v) => v.value);
        const i = values.indexOf(this.currentStatus);
        for (let j = i + 1; j < values.length; j++) {
            if (this.colourOf(values[j]) !== 'red') return values[j];
        }
        return null;
    }

    get actionLabel() {
        return this.selectedIsCurrent ? 'Mark Status as Complete' : 'Mark as Current Status';
    }

    get showAction() {
        if (!this.canEdit || this.editing) return false;
        // Another phase is open but no status in it has been picked yet.
        if (!this.selectedValue && this.shownPhaseIndex !== this.currentPhaseIndex) return false;
        if (this.selectedIsCurrent) {
            const c = this.statusColour;
            return !!this.nextStatus && c !== 'green' && c !== 'red';
        }
        return true;
    }

    // ---------- reason editor ----------

    get reasonOptions() {
        return this.reasonOptionsFor(this.pendingStatus);
    }

    get pendingStatusLabel() {
        const v = this.statusValues.find((s) => s.value === this.pendingStatus);
        return v ? v.label : this.pendingStatus;
    }

    get pendingIsChange() {
        return this.pendingStatus && this.pendingStatus !== this.currentStatus;
    }

    get editorHeading() {
        return this.pendingIsChange ? `Moving to: ${this.pendingStatusLabel}` : `Update ${this.reasonFieldLabel}`;
    }

    get reasonRequired() {
        return this.needsReason(this.pendingStatus);
    }

    get saveDisabled() {
        return this.saving || (this.reasonRequired && !this.pendingReason);
    }

    get saveLabel() {
        return this.pendingIsChange ? `Save as ${this.pendingStatusLabel}` : 'Save';
    }

    openReasonEditor(status, reason) {
        this.pendingStatus = status;
        this.pendingReason = reason || null;
        this.editing = true;
        // Move focus into the editor once it renders, so keyboard users land on the field.
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const field = this.template.querySelector('.reason-editor lightning-combobox, .reason-editor lightning-textarea');
            if (field && field.focus) field.focus();
        });
    }

    closeReasonEditor() {
        this.editing = false;
        this.pendingStatus = null;
        this.pendingReason = null;
    }

    // ---------- next steps ----------

    get nextSteps() {
        if (!this.record || !this.record.data) return [];
        const status = this.currentStatus;
        const colour = this.colourOf(status);
        const stage = statusStage(status, { green: this.greenStatuses, orange: this.orangeStatuses, red: this.redStatuses });

        const rawDate = this.raw(this.dateField);
        let ageDays = null;
        if (rawDate) {
            const [y, m, d] = String(rawDate).slice(0, 10).split('-').map(Number);
            const date = new Date(y, m - 1, d);
            const now = new Date();
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            ageDays = date <= today ? Math.floor((today - date) / 86400000) : null;
        }
        const consentRaw = this.raw(this.consentField);
        const consent = consentView(consentRaw === null ? null : String(consentRaw));
        const consentConfigured = !!(this.record.data.fields[textOrNull(this.consentField)]);

        return suggestNextSteps(
            {
                item: { actType: this.raw(this.typeField), contactName: this.contactName, contactId: this.raw('Contact__c') },
                stage,
                consentState: consent ? consent.state : null,
                consentConfigured,
                fatigued: !!(this.fatigue && this.fatigue.level === 'over'),
                ageDays,
                url: this.raw(this.urlField),
                description: this.raw(this.descriptionField)
            },
            MAX_STEPS
        ).map((s, i) => ({
            key: `step-${i}`,
            text: s.text,
            fromDescription: s.fromDescription,
            icon: s.fromDescription ? 'utility:description' : 'utility:forward'
        }));
    }

    get hasNextSteps() {
        return this.nextSteps.length > 0;
    }

    get usesDescription() {
        return this.nextSteps.some((s) => s.fromDescription);
    }

    get iconVariant() {
        return '';
    }

    // ---------- events ----------

    selectStep(value) {
        this.selectedValue = value === this.currentStatus ? null : value;
        this.selectedPhaseIndex = this.phaseIndexOf(value);
        if (value === this.currentStatus) {
            this.closeReasonEditor();
            return;
        }
        // A status that needs a reason opens the reason picker straight away.
        if (this.canEdit && this.asksForReason(value)) {
            this.openReasonEditor(value, null);
        } else {
            this.closeReasonEditor();
        }
    }

    /** Opening a phase: a one-status phase picks that status; otherwise its chips show. */
    selectPhase(index) {
        const phase = this.phaseModel.phases[index];
        if (!phase) return;
        if (phase.statuses.length === 1) {
            this.selectStep(phase.statuses[0].value);
            return;
        }
        this.selectedPhaseIndex = index;
        this.selectedValue = null;
        this.closeReasonEditor();
    }

    handleStepClick(event) {
        event.preventDefault();
        this.selectPhase(Number(event.currentTarget.dataset.index));
    }

    handleChipClick(event) {
        this.selectStep(event.currentTarget.dataset.value);
    }

    handleStepKeydown(event) {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            this.selectPhase(Number(event.currentTarget.dataset.index));
            return;
        }
        const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const last = this.phaseModel.phases.length - 1;
        const i = this.shownPhaseIndex;
        let next = i;
        if (event.key === 'ArrowRight') next = Math.min(last, i + 1);
        if (event.key === 'ArrowLeft') next = Math.max(0, i - 1);
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = last;
        // Arrow keys move between phases; Enter or Space opens one.
        this.selectedPhaseIndex = next;
        this.selectedValue = null;
        this.closeReasonEditor();
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const el = this.linkFor(next);
            if (el) el.focus();
        });
    }

    handleAction() {
        const target = this.selectedIsCurrent ? this.nextStatus : this.selectedValue;
        if (!target) return;
        if (this.asksForReason(target)) {
            this.openReasonEditor(target, null);
            return;
        }
        // No reason needed. Clear a dependent reason that no longer applies.
        this.save(target, this.isDependentReason ? null : undefined);
    }

    handleEditReason() {
        this.selectedValue = null;
        this.selectedPhaseIndex = null;
        this.openReasonEditor(this.currentStatus, getFieldValue(this.record.data, REASON_FIELD));
    }

    handleReasonChange(event) {
        this.pendingReason = event.detail.value;
    }

    handleCancelEdit() {
        this.selectedValue = null;
        this.selectedPhaseIndex = null;
        this.closeReasonEditor();
    }

    handleSaveReason() {
        this.save(this.pendingStatus, this.pendingReason || null);
    }

    async save(status, reason) {
        const fields = { Id: this.recordId, [STATUS]: status };
        if (reason !== undefined) fields[REASON] = reason;
        this.saving = true;
        try {
            await updateRecord({ fields });
            this.dispatchEvent(new ShowToastEvent({ title: 'Status updated', message: `Status is now ${status}.`, variant: 'success' }));
            this.selectedValue = null;
            this.selectedPhaseIndex = null;
            this.closeReasonEditor();
        } catch (e) {
            this.dispatchEvent(new ShowToastEvent({ title: 'Could not update status', message: errorText(e), variant: 'error', mode: 'sticky' }));
        } finally {
            this.saving = false;
        }
    }

    // ---------- contact fatigue ----------

    get fatigueOn() {
        return !this.hideFatigue;
    }

    /** Loads fatigue once the record is in, and again when the contact or status changes. */
    maybeLoadFatigue() {
        if (!this.fatigueOn || this.isLoading || !this.record || !this.record.data) return;
        const contactId = this.raw('Contact__c');
        const key = `${this.recordId}|${contactId}|${this.currentStatus}`;
        if (key === this._fatigueKey) return;
        this._fatigueKey = key;
        if (!contactId) {
            this.fatigue = null;
            return;
        }
        const excludedStatuses = this.statusValues.filter((v) => this.colourOf(v.value) === 'red').map((v) => v.value);
        Promise.resolve(
            getFatigue({
                actId: this.recordId,
                months: Number(this.fatigueMonths) || 6,
                threshold: Number(this.fatigueThreshold) || 3,
                excludedStatuses
            })
        )
            .then((result) => {
                this.fatigue = result;
            })
            .catch((e) => {
                this.fatigue = null;
                // eslint-disable-next-line no-console
                console.warn('Advocacy Status Path: contact fatigue could not be loaded', errorText(e));
            });
    }

    get isOpenAct() {
        const c = this.statusColour;
        return c !== 'green' && c !== 'red';
    }

    get fatigueLevel() {
        return this.fatigue ? this.fatigue.level : 'none';
    }

    get showFatigueBanner() {
        return this.isOpenAct && (this.fatigueLevel === 'over' || this.fatigueLevel === 'near');
    }

    get fatigueIsOver() {
        return this.fatigueLevel === 'over';
    }

    get fatigueClass() {
        return `fatigue fatigue_${this.fatigueIsOver ? 'red' : 'amber'}`;
    }

    get fatigueRole() {
        return this.fatigueIsOver ? 'alert' : 'status';
    }

    get fatigueIcon() {
        return this.fatigueIsOver ? 'utility:warning' : 'utility:info';
    }

    get fatigueIconVariant() {
        return this.fatigueIsOver ? 'error' : 'warning';
    }

    get fatigueTitle() {
        const f = this.fatigue;
        if (!f) return '';
        const who = f.contactName || 'This contact';
        return this.fatigueIsOver
            ? `Contact fatigue: ${who} has been asked ${f.count} times in ${f.months} months`
            : `${who} is close to the fatigue limit`;
    }

    get fatigueSub() {
        const f = this.fatigue;
        if (!f) return '';
        const where = f.accountName || 'the account';
        return this.fatigueIsOver
            ? `The limit is ${f.threshold} in ${f.months} months. Asking again risks the relationship; consider someone else at ${where}.`
            : `${f.count} act${f.count === 1 ? '' : 's'} in ${f.months} months. One more reaches the limit of ${f.threshold}.`;
    }

    get fatigueBadge() {
        const f = this.fatigue;
        return f && this.fatigueIsOver ? `Asked ${f.count}× in ${f.months} months` : null;
    }

    get dateFormat() {
        return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    }

    dayText(value) {
        return value ? this.dateFormat.format(new Date(`${value}T00:00:00`)) : '';
    }

    get fatigueHistory() {
        return ((this.fatigue && this.fatigue.history) || []).map((h, i) => {
            const colour = this.colourOf(h.status);
            const bits = [h.actType || h.name, h.status, h.actDate ? this.dayText(h.actDate) : 'No date'].filter(Boolean);
            return {
                key: `fh-${i}`,
                isThis: h.isThis,
                text: bits.join(' · '),
                note: h.isThis && !h.counted ? ' (not counted: undated or after today)' : '',
                dotClass: `dot dot_${colour === 'green' ? 'green' : colour === 'orange' ? 'orange' : 'blue'}`
            };
        });
    }

    contactUrl(id) {
        return `/lightning/r/Contact/${id}/view`;
    }

    get contactLink() {
        const id = this.raw('Contact__c');
        return id ? this.contactUrl(id) : null;
    }

    candidateView(c) {
        const initials = (c.name || '?')
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w.charAt(0))
            .join('')
            .toUpperCase();
        return {
            key: c.contactId,
            contactId: c.contactId,
            name: c.name,
            initials,
            url: this.contactUrl(c.contactId),
            best: c.best,
            subtitle: `${c.title || 'No title'} · ${c.lastAsked ? `Last asked ${this.dayText(c.lastAsked)}` : 'Never asked'}`,
            chips: (c.reasons || []).map((r, i) => ({ key: `${c.contactId}-${i}`, text: r.label, className: `why${r.positive ? ' why_up' : ''}` })),
            className: `alt${c.best ? ' alt_best' : ''}`,
            buttonVariant: c.best ? 'brand' : 'neutral'
        };
    }

    get suggestionItems() {
        return ((this.fatigue && this.fatigue.suggestions) || []).map((c) => this.candidateView(c));
    }

    get hasSuggestions() {
        return this.suggestionItems.length > 0;
    }

    get suggestionsHeading() {
        const f = this.fatigue;
        return f && f.accountName ? `Suggested contacts at ${f.accountName}` : 'Suggested contacts';
    }

    get canReassign() {
        const info = this.objectInfo && this.objectInfo.data;
        const field = info && info.fields && info.fields.Contact__c;
        return !!(this.fatigue && this.fatigue.canReassign && (!field || field.updateable));
    }

    get hasOtherContacts() {
        return !!(this.fatigue && this.fatigue.others && this.fatigue.others.length);
    }

    get otherContactOptions() {
        return ((this.fatigue && this.fatigue.others) || []).map((c) => ({
            value: c.contactId,
            label: `${c.name}${c.title ? ` (${c.title})` : ''}${c.fatigued ? ` · asked ${c.recentCount}× in ${this.fatigue.months} months` : ''}`
        }));
    }

    findCandidate(id) {
        const f = this.fatigue || {};
        return [...(f.suggestions || []), ...(f.others || [])].find((c) => c.contactId === id);
    }

    handleReassignPick(event) {
        const c = this.findCandidate(event.currentTarget.dataset.id);
        if (!c) return;
        this.reassignTo = c;
        this.choosingContact = false;
        this.resetConsent = true;
        this.addNote = true;
    }

    handleChooseContact() {
        this.choosingContact = true;
    }

    handleChooseCancel() {
        this.choosingContact = false;
    }

    handleChooseChange(event) {
        const c = this.findCandidate(event.detail.value);
        if (!c) return;
        this.reassignTo = c;
        this.choosingContact = false;
        this.resetConsent = true;
        this.addNote = true;
    }

    handleCancelReassign() {
        this.reassignTo = null;
    }

    handleResetConsentChange(event) {
        this.resetConsent = event.target.checked;
    }

    handleAddNoteChange(event) {
        this.addNote = event.target.checked;
    }

    get reassignTitle() {
        return this.reassignTo ? `Reassign this act to ${this.reassignTo.name}?` : '';
    }

    get reassignNewLabel() {
        const c = this.reassignTo;
        return c ? `${c.name}${c.title ? ` (${c.title})` : ''}` : '';
    }

    get reassignFatiguedWarning() {
        const c = this.reassignTo;
        return c && c.fatigued ? `${c.name} has also been asked ${c.recentCount} times in ${this.fatigue.months} months.` : null;
    }

    fieldInfo(name) {
        const info = this.objectInfo && this.objectInfo.data;
        const n = textOrNull(name);
        return info && n && info.fields ? info.fields[n] : null;
    }

    get canResetConsent() {
        const f = this.fieldInfo(this.consentField);
        return !!(f && f.updateable);
    }

    get canAddNote() {
        const f = this.fieldInfo(this.descriptionField);
        return !!(f && f.updateable);
    }

    get reassignNote() {
        const from = this.contactName || 'the previous contact';
        return `Reassigned from ${from} (contact fatigue), ${this.dateFormat.format(new Date())}.`;
    }

    get consentNoteText() {
        return `Reset Consent to blank. The consent on file was given by ${this.contactName || 'the previous contact'}.`;
    }

    get noteOptionText() {
        return `Add a note to the Description: “${this.reassignNote}”`;
    }

    async handleConfirmReassign() {
        const c = this.reassignTo;
        if (!c) return;
        const fields = { Id: this.recordId, Contact__c: c.contactId };
        if (this.resetConsent && this.canResetConsent) {
            const f = this.fieldInfo(this.consentField);
            fields[f.apiName] = f.dataType === 'Boolean' ? false : null;
        }
        if (this.addNote && this.canAddNote) {
            const f = this.fieldInfo(this.descriptionField);
            const current = this.raw(f.apiName) || '';
            const note = this.reassignNote;
            if (f.htmlFormatted) {
                const safe = note.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                fields[f.apiName] = `${current}<p>${safe}</p>`;
            } else {
                fields[f.apiName] = current ? `${current}\n\n${note}` : note;
            }
        }
        this.reassigning = true;
        try {
            await updateRecord({ fields });
            this.dispatchEvent(new ShowToastEvent({ title: 'Contact reassigned', message: `${c.name} is now the contact for this act.`, variant: 'success' }));
            this.reassignTo = null;
        } catch (e) {
            this.dispatchEvent(new ShowToastEvent({ title: 'Could not reassign', message: errorText(e), variant: 'error', mode: 'sticky' }));
        } finally {
            this.reassigning = false;
        }
    }

    // ---------- horizontal navigation ----------

    get viewport() {
        return this.template.querySelector('.path-viewport');
    }

    linkFor(index) {
        return [...this.template.querySelectorAll('a.slds-path__link')].find((a) => a.dataset.index === String(index));
    }

    connectedCallback() {
        this.optionalFieldList = this.buildOptionalFields();
        // eslint-disable-next-line no-undef
        if (typeof ResizeObserver !== 'undefined') {
            // eslint-disable-next-line no-undef
            this._resizeObserver = new ResizeObserver(() => this.updateScrollState());
        } else {
            this._onResize = () => this.updateScrollState();
            window.addEventListener('resize', this._onResize);
        }
    }

    disconnectedCallback() {
        if (this._resizeObserver) this._resizeObserver.disconnect();
        if (this._onResize) window.removeEventListener('resize', this._onResize);
        this._observing = false;
    }

    renderedCallback() {
        this.maybeLoadFatigue();
        const vp = this.viewport;
        if (!vp) return;
        if (this._resizeObserver && !this._observing) {
            this._resizeObserver.observe(vp);
            this._observing = true;
        }
        const target = this.shownPhaseIndex;
        if (target > -1 && target !== this._scrolledTo) {
            this._scrolledTo = target;
            this.scrollStepIntoView(target);
        }
        this.updateScrollState();
    }

    scrollStepIntoView(index) {
        const vp = this.viewport;
        const link = this.linkFor(index);
        const item = link && link.parentElement;
        if (!vp || !item) return;
        const left = item.offsetLeft;
        const right = left + item.offsetWidth;
        if (left < vp.scrollLeft) {
            vp.scrollLeft = Math.max(0, left - 24);
        } else if (right > vp.scrollLeft + vp.clientWidth) {
            vp.scrollLeft = right - vp.clientWidth + 24;
        }
    }

    updateScrollState() {
        const vp = this.viewport;
        if (!vp) return;
        const overflow = vp.scrollWidth > vp.clientWidth + 1;
        const left = overflow && vp.scrollLeft > 1;
        const right = overflow && vp.scrollLeft + vp.clientWidth < vp.scrollWidth - 1;
        // Only assign on change, so renderedCallback doesn't loop.
        if (overflow !== this.hasOverflow) this.hasOverflow = overflow;
        if (left !== this.canScrollLeft) this.canScrollLeft = left;
        if (right !== this.canScrollRight) this.canScrollRight = right;
    }

    get scrollLeftDisabled() {
        return !this.canScrollLeft;
    }

    get scrollRightDisabled() {
        return !this.canScrollRight;
    }

    handleScroll() {
        this.updateScrollState();
    }

    handleScrollLeft() {
        this.scrollByPage(-1);
    }

    handleScrollRight() {
        this.scrollByPage(1);
    }

    scrollByPage(direction) {
        const vp = this.viewport;
        if (!vp) return;
        const step = Math.max(vp.clientWidth * 0.8, 120);
        vp.scrollLeft = Math.max(0, Math.min(vp.scrollWidth - vp.clientWidth, vp.scrollLeft + direction * step));
        this.updateScrollState();
    }
}
