import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {AgentsView, BOT_ICON, BUS_NAME} from './nook/agents.js';
import {CalendarView} from './nook/calendar.js';
import {FocusView} from './nook/focus.js';
import {MusicView} from './nook/music.js';
import {NotificationsView} from './nook/notifications.js';
import {TrayView} from './nook/tray.js';
import {DropHelper} from './nook/drop.js';

const TAB_KEYS = {
    calendar: 'nook-calendar', focus: 'nook-focus', alerts: 'nook-notifications', tray: 'nook-tray', agents: 'nook-claude',
};

// The expanded notch: one view at a time, picked from the tab pill under it.
// onSwitch(key) lets the island spring to the new view's size; openView(key) opens the nook on a view
// by itself and returns false when there's no notch or that tab is off. Music is always there,
// the other tabs can be turned off in the settings.
export const Nook = GObject.registerClass(
class Nook extends St.BoxLayout {
    _init(island, onSwitch, openView) {
        super._init({style_class: 'di-nook', visible: false, x_expand: true});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._stack = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true});
        this.add_child(this._stack);
        this._tabs = new St.BoxLayout({style_class: 'di-nook-tabs', x_align: Clutter.ActorAlign.CENTER});
        this.add_child(this._tabs);

        const _ = island._gettext ?? (s => s);
        this.music = new MusicView(island);
        this.calendar = new CalendarView(_);
        this.focus = new FocusView(island, island._settings);
        this.alerts = new NotificationsView(_);
        this.tray = new TrayView(island._settings, () => island._nookHas('tray'), count => {
            if (!openView('tray'))
                island.toast('folder-download-symbolic', count === 1 ? _('Added to the tray') : _('%d files added to the tray', count));
        }, _);
        this.drop = new DropHelper(island, openView);
        this.agents = new AgentsView(island);
        // Claude Code hooks and the Nautilus script reach the views through this name
        this._ownerId = Gio.bus_own_name_on_connection(Gio.DBus.session, BUS_NAME, Gio.BusNameOwnerFlags.NONE, null, null);
        this.connect('destroy', () => {
            Gio.bus_unown_name(this._ownerId);
            this.drop.destroy();
        });
        this._views = new Map();
        for (const [key, label, iconName, view] of [
            ['music', _('Music'), 'media-playback-start-symbolic', this.music],
            ['calendar', _('Calendar'), 'x-office-calendar-symbolic', this.calendar],
            ['focus', _('Focus'), 'alarm-symbolic', this.focus],
            ['alerts', _('Notifications'), 'preferences-system-notifications-symbolic', this.alerts],
            ['tray', _('Tray'), 'folder-download-symbolic', this.tray],
            ['agents', _('Claude'), BOT_ICON, this.agents],
        ]) {
            view.visible = false;
            this._stack.add_child(view);
            const box = new St.BoxLayout({style_class: 'di-nook-tab-box'});
            box.add_child(new St.Icon({gicon: typeof iconName === 'string' ? Gio.ThemedIcon.new(iconName) : iconName, style_class: 'di-nook-tab-icon'}));
            const text = new St.Label({text: label, visible: false, y_align: Clutter.ActorAlign.CENTER});
            box.add_child(text);
            const button = new St.Button({style_class: 'di-nook-tab', accessible_name: label, child: box});
            button.connect('clicked', () => onSwitch(key));
            this._tabs.add_child(button);
            this._views.set(key, {view, button, text});
        }
        this.current = null;
        this._settings = island._settings;
        this._settings.connectObject(...Object.values(TAB_KEYS).flatMap(key => [`changed::${key}`, () => this._syncTabs()]), this);
        this.connect('destroy', () => this._settings.disconnectObject(this));
        this._syncTabs();
    }

    has(key) {
        return !TAB_KEYS[key] || this._settings.get_boolean(TAB_KEYS[key]);
    }

    _syncTabs() {
        for (const [key, {button}] of this._views)
            button.visible = this.has(key);
        // The open tab was just turned off
        if (this.current && !this.has(this.current) && this.visible)
            this.show('music');
    }

    get tabCount() {
        return [...this._views.keys()].filter(key => this.has(key)).length;
    }

    show(key) {
        this.current = key;
        for (const [k, {view, button, text}] of this._views) {
            const active = k === key;
            view.visible = active;
            text.visible = active;
            if (active)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
        }
        this._views.get(key).view.onShown?.();
    }

    // Typing a to-do or a Claude request waiting: the nook stays open when the pointer wanders off
    get busy() {
        // the drop window covers the notch while dragging, so the pointer "leaves" the island
        return this.focus.editing || this.agents.pending > 0 || this.drop.active;
    }

    closed() {
        this.focus.onClosed();
    }

    // A waiting Claude request first, else the last used view, else music when something plays
    open(hasMusic) {
        const fallback = hasMusic || !this.has('calendar') ? 'music' : 'calendar';
        this.show(this.agents.pending && this.has('agents') ? 'agents'
            : this.current && this.has(this.current) ? this.current : fallback);
    }
});
