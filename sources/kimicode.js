import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {PENDING_TIMEOUT_MS, chipLabelFor, stepKimi} from '../kimi/state.js';

const BUS_NAME = 'org.gnome.Shell.Extensions.DynamicIsland';
const OBJECT_PATH = '/org/gnome/Shell/Extensions/DynamicIsland';
const IFACE_XML = `<node><interface name="${BUS_NAME}.Kimi">
  <method name="Notify"><arg type="s" direction="in" name="event"/></method>
</interface></node>`;
const ICON_DIR = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('icons');

// Shows Kimi Code's four short statuses (Working, Approve, Reply, Done) in the island, fed by
// kimi/notch-hook.js over D-Bus. Never interrupts non-Kimi toasts; Approves and Replies disappear
// after PENDING_TIMEOUT_MS if nobody answers, while Working stays until the turn ends.
export class KimiCodeSource {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._state = null;
        this._permTimerId = 0;
        this._queueTimerId = 0;
        this._pendingToast = null;
        this._icon = new Gio.FileIcon({file: ICON_DIR.get_child('kimi.png')});
        this._activate = () => this._activateKimi();

        this._dbus = Gio.DBusExportedObject.wrapJSObject(IFACE_XML, this);
        this._dbus.export(Gio.DBus.session, OBJECT_PATH);
        settings.connectObject(
            'changed::show-kimi-code', () => {
                if (!settings.get_boolean('show-kimi-code'))
                    this._reset();
                else
                    this._syncChip();
            },
            'changed::show-kimi-working', () => this._syncChip(),
            this);
        globalThis.global?.display?.connectObject('notify::focus-window', () => {
            if (this._isKimiFocused())
                this._dismissMine();
        }, this);
    }

    destroy() {
        this._dbus.unexport();
        this._settings.disconnectObject(this);
        globalThis.global?.display?.disconnectObject(this);
        this._clearPermTimer();
        this._clearQueueTimer();
        this._dismissMine();
        this._island?.setIndicator('kimi', null);
        this._island = null;
        this._settings = null;
    }

    // D-Bus method, called by kimi/notch-hook.js with {"state": action}
    Notify(raw) {
        let data;
        try {
            data = JSON.parse(raw);
        } catch {
            return;
        }
        if (!this._island || !this._settings.get_boolean('show-kimi-code'))
            return;
        const next = stepKimi(this._state, data.state, {kimiFocused: this._isKimiFocused()});
        if (!next)
            return;

        if (next.clearTimer)
            this._clearPermTimer();
        if (next.clearQueuedToast) {
            this._pendingToast = null;
            this._clearQueueTimer();
        }
        this._state = next.state;
        this._syncChip();

        if (next.dismissToast && !next.toast)
            this._dismissMine();

        if (next.toast)
            this._queueOrToast(next.toast, next.toastDuration, {dismissFirst: next.dismissToast});
        if (next.armTimer)
            this._armPendingTimeout(next.state);
    }

    _armPendingTimeout(expectedState) {
        this._clearPermTimer();
        this._permTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PENDING_TIMEOUT_MS, () => {
            this._permTimerId = 0;
            if (this._state === expectedState) {
                this._state = null;
                this._pendingToast = null;
                this._clearQueueTimer();
                this._dismissMine();
                this._syncChip();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearPermTimer() {
        if (this._permTimerId)
            GLib.source_remove(this._permTimerId);
        this._permTimerId = 0;
    }

    _clearQueueTimer() {
        if (this._queueTimerId)
            GLib.source_remove(this._queueTimerId);
        this._queueTimerId = 0;
    }

    _dismissMine() {
        this._island?.dismissToast?.('kimi');
    }

    _isKimiFocused() {
        const win = globalThis.global?.display?.focus_window;
        const cls = win?.get_wm_class?.() ?? win?.wm_class ?? '';
        return typeof cls === 'string' && cls.toLowerCase().includes('kimi');
    }

    _reset() {
        this._state = null;
        this._pendingToast = null;
        this._clearPermTimer();
        this._clearQueueTimer();
        this._dismissMine();
        this._island.setIndicator('kimi', null);
    }

    // Never steals the island from a non-Kimi toast (volume, battery, etc.); queues until it finishes
    _queueOrToast(text, duration, {dismissFirst = false} = {}) {
        if (!this._island)
            return;
        if (dismissFirst)
            this._dismissMine();
        const job = {text, duration};
        if (this._island.activeToastSource) {
            if (this._island.activeToastSource === 'kimi' && !dismissFirst)
                return;
            this._pendingToast = job;
            this._scheduleQueue();
            return;
        }
        this._pendingToast = null;
        this._showToast(job);
    }

    _scheduleQueue() {
        if (this._queueTimerId || !this._pendingToast)
            return;
        let tries = 0;
        this._queueTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
            if (!this._island || !this._pendingToast) {
                this._queueTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (!this._island.activeToastSource) {
                const job = this._pendingToast;
                this._pendingToast = null;
                this._queueTimerId = 0;
                this._showToast(job);
                return GLib.SOURCE_REMOVE;
            }
            if (++tries >= 6) {
                this._pendingToast = null;
                this._queueTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _showToast({text, duration}) {
        this._island.toast(this._icon, text, {duration, source: 'kimi', onClick: this._activate});
    }

    _syncChip() {
        if (!this._island)
            return;
        if (!this._settings.get_boolean('show-kimi-code')) {
            this._island.setIndicator('kimi', null);
            return;
        }
        const label = chipLabelFor(this._state, this._settings.get_boolean('show-kimi-working'));
        if (label) {
            this._island.setIndicator('kimi', {
                icon: this._icon,
                text: label,
                onClick: this._activate,
            });
        } else {
            this._island.setIndicator('kimi', null);
        }
    }

    async _activateKimi() {
        try {
            const {default: Shell} = await import('gi://Shell');
            const appSystem = Shell.AppSystem.get_default();
            const app = appSystem.lookup_app('kimi-code.desktop') ||
                appSystem.get_installed().find(a => (a.get_name() ?? '').toLowerCase().includes('kimi code'));
            if (app) {
                app.activate();
                return;
            }
        } catch (e) {
            console.warn(`dynamic-island: Shell lookup failed: ${e.message}`);
        }
        // Fallback when launched without an installed .desktop file: focus an open Kimi window
        const display = globalThis.global?.display;
        for (const win of display?.get_tab_list(2, null) ?? []) {
            if ((win.get_wm_class?.() ?? '').toLowerCase().includes('kimi')) {
                win.activate(globalThis.global.get_current_time());
                break;
            }
        }
    }
}
