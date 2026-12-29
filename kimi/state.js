// Pure state machine for Kimi Code status in the island (no GNOME imports: tested by tests/kimi.test.js).
// Only four short labels are ever shown: Working, Approve, Reply, Done.
export const PENDING_TIMEOUT_MS = 30 * 1000;
export const KIMI_LABELS = {
    working: 'Working',
    permission: 'Approve',
    question: 'Reply',
    done: 'Done',
};

const isMain = event => {
    const id = event.agent_id;
    return id === undefined || id === '' || id === 'main';
};

const toolName = event => event.tool_name ?? event.toolName ?? '';

// Kimi Code hook payload (stdin JSON) → action for the island, or null when not relevant.
// PreToolUse is also hooked for AskUserQuestion: when the user answers or dismisses it,
// PostToolUse / PostToolUseFailure returns the agent to Working.
export function mapHookEvent(event) {
    if (!event || typeof event !== 'object')
        return null;
    const tool = toolName(event);
    switch (event.hook_event_name) {
    case 'TurnStarted':
        return isMain(event) ? 'working' : null;
    case 'PreToolUse':
        return tool === 'AskUserQuestion' ? 'question' : null;
    case 'PostToolUse':
    case 'PostToolUseFailure':
        return tool === 'AskUserQuestion' ? 'working' : null;
    case 'TaskStarted':
        return (event.kind ?? event.task_type) === 'question' ? 'question' : null;
    case 'PermissionRequest':
        return tool === 'AskUserQuestion' ? 'question' : 'permission';
    case 'PermissionResult':
        return 'permission_end';
    case 'Stop':
        return isMain(event) ? 'done' : null;
    case 'Interrupt':
    case 'StopFailure':
        return isMain(event) ? 'clear' : null;
    case 'SessionEnd':
        return 'clear';
    default:
        return null;
    }
}

// Pure transition: given current state (null | 'working' | 'permission' | 'question') and an action,
// describes what the UI should do. `kimiFocused` suppresses popups while the user looks at Kimi Code.
export function stepKimi(current, action, {kimiFocused = false} = {}) {
    const out = {
        state: current,
        toast: null,
        toastDuration: 0,
        dismissToast: false,
        clearTimer: true,
        armTimer: false,
        clearQueuedToast: false,
    };

    switch (action) {
    case 'working':
        out.state = 'working';
        if (current === 'question' || current === 'permission')
            out.dismissToast = true;
        return out;
    case 'permission':
    case 'question': {
        out.state = action;
        out.clearTimer = true;
        out.armTimer = true;
        const label = KIMI_LABELS[action];
        if (!kimiFocused) {
            out.toast = label;
            out.toastDuration = 8000;
            // Replace an earlier Kimi toast of ours, never another feature's toast
            out.dismissToast = true;
        }
        return out;
    }
    case 'permission_end':
        if (current !== 'permission')
            return null;
        out.state = 'working';
        out.dismissToast = true;
        out.clearQueuedToast = true;
        return out;
    case 'done':
        out.state = null;
        out.dismissToast = true;
        out.clearQueuedToast = true;
        if (!kimiFocused) {
            out.toast = KIMI_LABELS.done;
            out.toastDuration = 2800;
        }
        return out;
    case 'clear':
        out.state = null;
        out.dismissToast = true;
        out.clearQueuedToast = true;
        return out;
    default:
        return null;
    }
}

export function chipLabelFor(state, showWorking) {
    if (state === 'permission')
        return KIMI_LABELS.permission;
    if (state === 'question')
        return KIMI_LABELS.question;
    if (state === 'working' && showWorking)
        return KIMI_LABELS.working;
    return null;
}
