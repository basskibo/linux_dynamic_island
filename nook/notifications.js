import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

const MAX_ROWS = 5;

function ago(datetime, _) {
    const minutes = Math.floor(GLib.DateTime.new_now_local().difference(datetime) / 6e7);
    if (minutes < 1)
        return _('now');
    if (minutes < 60)
        return _('%dm', minutes);
    return minutes < 1440 ? _('%dh', Math.floor(minutes / 60)) : _('%dd', Math.floor(minutes / 1440));
}

// The shell's notifications (what the clock's menu would list), newest first.
// A click activates one, × dismisses it.
export const NotificationsView = GObject.registerClass(
class NotificationsView extends St.BoxLayout {
    _init(gettext = s => s) {
        super._init({style_class: 'di-alerts'});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._gettext = gettext;
        const _ = gettext;
        const header = new St.BoxLayout({style_class: 'di-alerts-header'});
        header.add_child(new St.Label({text: _('Notifications'), style_class: 'di-alerts-title', x_expand: true}));
        this._clear = new St.Button({style_class: 'di-alerts-clear', label: _('Clear')});
        this._clear.connect('clicked', () => {
            for (const notification of this._notifications())
                notification.destroy(MessageTray.NotificationDestroyedReason.DISMISSED);
        });
        header.add_child(this._clear);
        this.add_child(header);
        this._list = new St.BoxLayout({style_class: 'di-alerts-list'});
        this._list.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this.add_child(this._list);

        // Sources come and go; their notifications are watched while the view is on screen
        Main.messageTray.connectObject('source-added', () => this._queue(), 'source-removed', () => this._queue(), this);
        this.connect('notify::mapped', () => this._queue());
        this.connect('destroy', () => {
            if (this._idleId)
                GLib.source_remove(this._idleId);
            this._idleId = 0;
            this._unwatch();
        });
    }

    get count() {
        return this._notifications().length;
    }

    _notifications() {
        return Main.messageTray.getSources().flatMap(source => source.notifications)
            .sort((a, b) => b.datetime.compare(a.datetime));
    }

    _unwatch() {
        Main.messageTray.disconnectObject(this);
        for (const source of this._watched ?? [])
            source.disconnectObject(this);
        this._watched = [];
    }

    // Several changes at once (Clear, a source going away) rebuild once
    _queue() {
        if (this._idleId || !this.mapped)
            return;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._idleId = 0;
            this._build();
            return GLib.SOURCE_REMOVE;
        });
    }

    onShown() {
        this._build();
    }

    _build() {
        for (const source of this._watched ?? [])
            source.disconnectObject(this);
        this._watched = Main.messageTray.getSources();
        for (const source of this._watched)
            source.connectObject('notification-added', () => this._queue(), 'notification-removed', () => this._queue(), this);

        const _ = this._gettext;
        this._list.destroy_all_children();
        const notifications = this._notifications();
        this._clear.visible = notifications.length > 0;
        if (!notifications.length)
            this._list.add_child(new St.Label({style_class: 'di-alerts-empty', text: _('No notifications')}));
        for (const notification of notifications.slice(0, MAX_ROWS))
            this._list.add_child(this._row(notification));
        if (notifications.length > MAX_ROWS)
            this._list.add_child(new St.Label({style_class: 'di-alerts-more', text: _('+%d more', notifications.length - MAX_ROWS)}));
    }

    _row(notification) {
        const _ = this._gettext;
        const row = new St.Button({style_class: 'di-alert', x_expand: true, can_focus: true});
        const box = new St.BoxLayout({style_class: 'di-alert-box', x_expand: true});
        row.set_child(box);
        box.add_child(new St.Icon({style_class: 'di-alert-icon', gicon: notification.gicon ?? notification.source.icon, y_align: Clutter.ActorAlign.CENTER}));

        const text = new St.BoxLayout({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        text.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        const top = new St.BoxLayout({style_class: 'di-alert-top'});
        const title = new St.Label({style_class: 'di-alert-title', text: notification.title || notification.source.title || '', x_expand: true});
        top.add_child(title);
        top.add_child(new St.Label({style_class: 'di-alert-time', text: ago(notification.datetime, _)}));
        text.add_child(top);
        const body = new St.Label({style_class: 'di-alert-body', text: (notification.body ?? '').replace(/\s+/g, ' ').trim()});
        body.visible = !!body.text;
        text.add_child(body);
        for (const label of [title, body])
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        box.add_child(text);

        const close = new St.Button({style_class: 'di-alert-close', accessible_name: _('Dismiss'), y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'window-close-symbolic'})});
        close.connect('clicked', () => notification.destroy(MessageTray.NotificationDestroyedReason.DISMISSED));
        box.add_child(close);
        row.connect('clicked', () => notification.activate());
        return row;
    }
});
