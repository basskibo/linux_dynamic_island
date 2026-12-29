// Run with: gjs -m tests/kimi.test.js
import {PENDING_TIMEOUT_MS, chipLabelFor, mapHookEvent, stepKimi} from '../kimi/state.js';

const assert = (cond, msg) => {
    if (!cond)
        throw new Error(msg);
};

// --- mapHookEvent: hook JSON → actions, ignoring what doesn't belong

assert(mapHookEvent({hook_event_name: 'TurnStarted', agent_id: 'main'}) === 'working', 'TurnStarted main → working');
assert(mapHookEvent({hook_event_name: 'TurnStarted', agent_id: 'subagent-1'}) === null, 'subagent TurnStarted ignored');
assert(mapHookEvent({hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion'}) === 'question', 'AskUserQuestion → question');
assert(mapHookEvent({hook_event_name: 'PreToolUse', tool_name: 'Bash'}) === null, 'Bash PreToolUse ignored');
assert(mapHookEvent({hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion'}) === 'working', 'answered → working');
assert(mapHookEvent({hook_event_name: 'PostToolUseFailure', tool_name: 'AskUserQuestion'}) === 'working', 'dismissed question → working');
assert(mapHookEvent({hook_event_name: 'TaskStarted', kind: 'question'}) === 'question', 'background question task → question');
assert(mapHookEvent({hook_event_name: 'TaskStarted', kind: 'process'}) === null, 'process task ignored');
assert(mapHookEvent({hook_event_name: 'PermissionRequest', tool_name: 'Bash'}) === 'permission', 'PermissionRequest → permission');
assert(mapHookEvent({hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion'}) === 'question', 'question permission → question');
assert(mapHookEvent({hook_event_name: 'PermissionResult', tool_name: 'Bash'}) === 'permission_end', 'PermissionResult → permission_end');
assert(mapHookEvent({hook_event_name: 'Stop', agent_id: 'main', response_text: 'very long text'}) === 'done', 'Stop → done without body');
assert(mapHookEvent({hook_event_name: 'Stop', agent_id: 'subagent-2'}) === null, 'subagent Stop ignored');
assert(mapHookEvent({hook_event_name: 'Interrupt', agent_id: 'main'}) === 'clear', 'Interrupt → clear');
assert(mapHookEvent({hook_event_name: 'StopFailure', agent_id: 'main'}) === 'clear', 'StopFailure → clear');
assert(mapHookEvent({hook_event_name: 'SessionEnd'}) === 'clear', 'SessionEnd → clear');
assert(mapHookEvent(null) === null && mapHookEvent({}) === null, 'invalid events ignored');

// --- stepKimi + chipLabelFor: only four labels, pending auto-expire, working persists

assert(PENDING_TIMEOUT_MS === 30000, 'pending timeout is 30s');

let s = null;
let step = stepKimi(s, 'working');
s = step.state;
assert(s === 'working' && chipLabelFor(s, true) === 'Working', 'working chip label');
assert(step.toast === null && step.armTimer === false, 'working has no toast and no expiry timer');

step = stepKimi(s, 'permission');
s = step.state;
assert(s === 'permission' && chipLabelFor(s, true) === 'Approve', 'Approve chip');
assert(step.toast === 'Approve' && step.toastDuration === 8000 && step.armTimer === true, 'Approve toast + timer');

// permission_end closes toast and restores working chip
step = stepKimi(s, 'permission_end');
assert(step.state === 'working' && step.dismissToast === true, 'permission_end restores working and dismisses toast');
assert(chipLabelFor(step.state, true) === 'Working', 'working chip after permission_end');

// question lifecycle and expiry (state resets to null on expiry in the source)
s = stepKimi(s, 'question').state;
assert(chipLabelFor(s, true) === 'Reply', 'Reply chip');
assert(stepKimi(s, 'permission_end') === null, 'permission_end ignored when waiting on question');

// Done: brief toast, clears chip
step = stepKimi('working', 'done');
assert(step.state === null && step.toast === 'Done' && step.toastDuration === 2800, 'Done toast and state reset');
assert(chipLabelFor(step.state, true) === null, 'no chip after Done');

// Focused on Kimi window: no popups for Done / Approve, Approve chip still armed
step = stepKimi('working', 'done', {kimiFocused: true});
assert(step.toast === null && step.dismissToast === true, 'no Done toast when focused');
step = stepKimi('working', 'permission', {kimiFocused: true});
assert(step.toast === null && step.armTimer === true, 'Approve chip armed without toast when focused');

// clear (interrupt / session end): no toast, silent cleanup
step = stepKimi('permission', 'clear');
assert(step.state === null && step.toast === null && step.dismissToast && step.clearQueuedToast, 'clear is silent');

// Only four labels exist
assert(JSON.stringify(Object.values({w: chipLabelFor('working', true), a: chipLabelFor('permission'), q: chipLabelFor('question'), d: 'Done'}).sort())
    === JSON.stringify(['Approve', 'Done', 'Reply', 'Working']), 'exact four labels');

print('ok');
