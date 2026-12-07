import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

export const BUS_NAME = 'org.gnome.Shell.Extensions.DynamicIsland';
const OBJECT_PATH = '/org/gnome/Shell/Extensions/DynamicIsland';
const IFACE = `<node><interface name="${BUS_NAME}.Agents">
  <method name="Ask"><arg type="s" direction="in" name="request"/><arg type="s" direction="out" name="decision"/></method>
  <method name="Notify"><arg type="s" direction="in" name="event"/></method>
</interface></node>`;
// Nobody answered: let the terminal prompt take over, before Claude Code's 10 minute hook timeout
const ASK_TIMEOUT_S = 9 * 60;
const MAX_CARDS = 3;
const CLAUDE = '#d97757';
export const BOT_ICON = new Gio.FileIcon({file: Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('icons/claude-bot.svg')});

const project = cwd => GLib.path_get_basename(cwd || '') || 'Claude Code';

// What the tool is about to do, in one line
function describe(tool, input = {}) {
    const text = input.command ?? input.file_path ?? input.url ?? input.pattern ?? input.prompt ?? JSON.stringify(input);
    return String(text).replace(/\s+/g, ' ').slice(0, 300);
}

// Approval requests from Claude Code hooks (claude/notch-hook.js), answered from the notch.
// Ask() is held until the user picks Allow or Deny, the hook goes away, or the timeout hits.
export const AgentsView = GObject.registerClass(
class AgentsView extends St.BoxLayout {
    _init(island) {
        super._init({style_class: 'di-agents'});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._island = island;
        this._gettext = island._gettext ?? (s => s);
        this._requests = [];
        this._nextId = 1;

        const header = new St.BoxLayout({style_class: 'di-agents-header'});
        header.add_child(new St.Label({text: 'Claude Code', style_class: 'di-agents-title', x_expand: true}));
        this._count = new St.Label({style_class: 'di-agents-count'});
        header.add_child(this._count);
        this.add_child(header);
        this._list = new St.BoxLayout({style_class: 'di-agents-list'});
        this._list.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this.add_child(this._list);
        this._rebuild();

        this._dbus = Gio.DBusExportedObject.wrapJSObject(IFACE, this);
        this._dbus.export(Gio.DBus.session, OBJECT_PATH);
        this.connect('destroy', () => this._onDestroy());
    }

    _onDestroy() {
        this._destroyed = true;
        this._dbus.unexport();
        // Pending hooks fall back to the terminal prompt
        for (const request of [...this._requests])
            this._finish(request, 'ask');
    }

    get pending() {
        return this._requests.length;
    }

    // ---- D-Bus

    AskAsync([raw], invocation) {
        let data;
        try {
            data = JSON.parse(raw);
        } catch {
            invocation.return_value(new GLib.Variant('(s)', ['ask']));
            return;
        }
        const request = {id: this._nextId++, data, invocation, timeoutId: 0, watchId: 0};
        request.timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ASK_TIMEOUT_S, () => {
            request.timeoutId = 0;
            this._finish(request, 'ask');
            return GLib.SOURCE_REMOVE;
        });
        // The hook was killed (Claude answered in the terminal, or gave up): drop the card
        request.watchId = Gio.bus_watch_name_on_connection(Gio.DBus.session, invocation.get_sender(),
            Gio.BusNameWatcherFlags.NONE, null, () => this._finish(request, null));
        this._requests.push(request);
        this._rebuild();
        // Only the notch can show the request; elsewhere Claude asks in the terminal right away.
        // On the notch the bot shows up next to it, and opening the notch goes to the request.
        if (!this._island._nookHas('agents'))
            this._finish(request, 'ask');
    }

    Notify(raw) {
        const _ = this._gettext;
        let data = {};
        try {
            data = JSON.parse(raw);
        } catch {}
        const message = String(data.message ?? _('Claude Code needs you')).slice(0, 120);
        this._island.toast(BOT_ICON, `${project(data.cwd)} · ${message}`, {color: CLAUDE, duration: 4000});
    }

    // decision null: the caller is gone, nothing to answer
    _finish(request, decision) {
        const index = this._requests.indexOf(request);
        if (index < 0)
            return;
        this._requests.splice(index, 1);
        if (request.timeoutId)
            GLib.source_remove(request.timeoutId);
        Gio.bus_unwatch_name(request.watchId);
        if (decision) {
            try {
                request.invocation.return_value(new GLib.Variant('(s)', [decision]));
            } catch (e) {
                console.warn(`dynamic-island: could not answer Claude Code: ${e.message}`);
            }
        }
        if (!this._destroyed)
            this._rebuild();
    }

    // ---- UI

    _rebuild() {
        const _ = this._gettext;
        this._list.destroy_all_children();
        const count = this._requests.length;
        this._count.text = count ? _('%d waiting', count) : '';
        this._island.setIndicator('claude', count ? {icon: BOT_ICON, text: String(count), color: CLAUDE, onClick: () => this._island._openNook('agents')} : null);
        if (!count) {
            this._list.add_child(new St.Label({style_class: 'di-agents-empty', text: _('Nothing to approve. Requests from Claude Code show up here.')}));
            return;
        }
        for (const request of this._requests.slice(0, MAX_CARDS))
            this._list.add_child(this._card(request));
        if (count > MAX_CARDS)
            this._list.add_child(new St.Label({style_class: 'di-agents-more', text: _('+%d more', count - MAX_CARDS)}));
    }

    _card(request) {
        const _ = this._gettext;
        const {tool_name: tool = _('Tool'), tool_input: input, cwd} = request.data;
        const card = new St.BoxLayout({style_class: 'di-agent-card'});
        const text = new St.BoxLayout({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        text.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        text.add_child(new St.Label({style_class: 'di-agent-meta', text: `${project(cwd)} · ${tool}`}));
        const detail = new St.Label({style_class: 'di-agent-detail', text: describe(tool, input)});
        detail.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        text.add_child(detail);
        card.add_child(text);
        for (const [label, decision] of [[_('Deny'), 'deny'], [_('Allow'), 'allow']]) {
            const button = new St.Button({style_class: `di-agent-${decision}`, label, y_align: Clutter.ActorAlign.CENTER});
            button.connect('clicked', () => this._finish(request, decision));
            card.add_child(button);
        }
        return card;
    }
});
