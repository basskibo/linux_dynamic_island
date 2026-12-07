import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

const OBJECT_PATH = '/org/gnome/Shell/Extensions/DynamicIsland/Tray';
const IFACE = `<node><interface name="org.gnome.Shell.Extensions.DynamicIsland.Tray">
  <method name="Add"><arg type="as" direction="in" name="uris"/></method>
</interface></node>`;
const MAX_FILES = 50;
const MAX_TILES = 6;

function iconButton(iconName, label, callback) {
    const button = new St.Button({style_class: 'di-tile-action', accessible_name: label, child: new St.Icon({icon_name: iconName})});
    button.connect('clicked', callback);
    return button;
}

// Files kept for later (the "tray" setting, as URIs). They arrive through Add() from the
// "Send to notch" Nautilus script; a tile opens the file, shows it in its folder, copies it or drops it.
export const TrayView = GObject.registerClass(
class TrayView extends St.BoxLayout {
    _init(settings, enabled, onAdded, gettext = s => s) {
        super._init({style_class: 'di-tray'});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._settings = settings;
        this._enabled = enabled;
        this._onAdded = onAdded;
        this._gettext = gettext;
        const _ = gettext;
        const header = new St.BoxLayout({style_class: 'di-tray-header'});
        header.add_child(new St.Label({text: _('Files tray'), style_class: 'di-tray-title', x_expand: true}));
        this._clear = new St.Button({style_class: 'di-tray-clear', label: _('Clear')});
        this._clear.connect('clicked', () => settings.set_strv('tray', []));
        header.add_child(this._clear);
        this.add_child(header);
        this._tiles = new St.BoxLayout({style_class: 'di-tray-tiles'});
        this.add_child(this._tiles);
        this._build();
        settings.connectObject('changed::tray', () => this._build(), this);

        this._dbus = Gio.DBusExportedObject.wrapJSObject(IFACE, this);
        this._dbus.export(Gio.DBus.session, OBJECT_PATH);
        this.connect('destroy', () => {
            this._dbus.unexport();
            settings.disconnectObject(this);
        });
    }

    // ---- D-Bus: only local files, newest first, no duplicates
    Add(uris) {
        const added = uris.filter(uri => typeof uri === 'string' && uri.startsWith('file://'));
        // Tray turned off in the settings: the files are not taken
        if (!added.length || !this._enabled())
            return;
        const kept = this._settings.get_strv('tray').filter(uri => !added.includes(uri));
        this._settings.set_strv('tray', [...added, ...kept].slice(0, MAX_FILES));
        this._onAdded(added.length);
    }

    get count() {
        return this._settings.get_strv('tray').length;
    }

    _remove(uri) {
        this._settings.set_strv('tray', this._settings.get_strv('tray').filter(u => u !== uri));
    }

    _build() {
        this._tiles.destroy_all_children();
        // Files deleted or moved since are dropped from the list
        const uris = this._settings.get_strv('tray');
        const files = uris.map(uri => Gio.File.new_for_uri(uri)).filter(file => file.query_exists(null));
        if (files.length !== uris.length) {
            this._settings.set_strv('tray', files.map(file => file.get_uri()));
            return;
        }
        const _ = this._gettext;
        this._clear.visible = files.length > 0;
        if (!files.length) {
            const empty = new St.BoxLayout({style_class: 'di-tray-empty', x_expand: true});
            empty.layout_manager.orientation = Clutter.Orientation.VERTICAL;
            empty.add_child(new St.Icon({icon_name: 'folder-download-symbolic', style_class: 'di-tray-empty-icon', x_align: Clutter.ActorAlign.CENTER}));
            empty.add_child(new St.Label({text: _('In Files, right-click › Scripts › Send to notch'), x_align: Clutter.ActorAlign.CENTER}));
            this._tiles.add_child(empty);
            return;
        }
        for (const file of files.slice(0, MAX_TILES))
            this._tiles.add_child(this._tile(file));
        if (files.length > MAX_TILES)
            this._tiles.add_child(new St.Label({style_class: 'di-tray-more', text: `+${files.length - MAX_TILES}`, y_align: Clutter.ActorAlign.CENTER}));
    }

    _tile(file) {
        const _ = this._gettext;
        const uri = file.get_uri();
        let info = null;
        try {
            info = file.query_info('standard::icon,standard::display-name', Gio.FileQueryInfoFlags.NONE, null);
        } catch {}
        const tile = new St.BoxLayout({style_class: 'di-tile', reactive: true, track_hover: true});
        tile.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        const open = new St.Button({style_class: 'di-tile-open', accessible_name: _('Open %s', file.get_basename())});
        const body = new St.BoxLayout();
        body.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        body.add_child(new St.Icon({gicon: info?.get_icon() ?? new Gio.ThemedIcon({name: 'text-x-generic'}), style_class: 'di-tile-icon', x_align: Clutter.ActorAlign.CENTER}));
        const name = new St.Label({style_class: 'di-tile-name', text: info?.get_display_name() ?? file.get_basename()});
        name.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        body.add_child(name);
        open.set_child(body);
        open.connect('clicked', () => this._launch(uri));
        tile.add_child(open);

        const actions = new St.BoxLayout({style_class: 'di-tile-actions', x_align: Clutter.ActorAlign.CENTER, opacity: 0});
        actions.add_child(iconButton('folder-open-symbolic', _('Show in folder'), () => this._showInFolder(uri)));
        actions.add_child(iconButton('edit-copy-symbolic', _('Copy file'), () => this._copy(uri)));
        actions.add_child(iconButton('window-close-symbolic', _('Remove from tray'), () => this._remove(uri)));
        tile.add_child(actions);
        tile.connect('notify::hover', () => (actions.opacity = tile.hover ? 255 : 0));
        return tile;
    }

    _launch(uri) {
        Gio.AppInfo.launch_default_for_uri_async(uri, global.create_app_launch_context(0, -1), null, (o, res) => {
            try {
                Gio.AppInfo.launch_default_for_uri_finish(res);
            } catch (e) {
                console.warn(`dynamic-island: could not open ${uri}: ${e.message}`);
            }
        });
    }

    _showInFolder(uri) {
        Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
            'ShowItems', new GLib.Variant('(ass)', [[uri], '']), null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    // Pasting in Files (or a chat app) gets the file itself, like Ctrl+C on it in Files
    _copy(uri) {
        St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'x-special/gnome-copied-files',
            new GLib.Bytes(new TextEncoder().encode(`copy\n${uri}`)));
    }
});
