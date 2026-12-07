import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// Marks static option labels for xgettext extraction before runtime translation
const N_ = s => s;

const POSITIONS = [
    ['top-center', N_('Top center')], ['top-left', N_('Top left')], ['top-right', N_('Top right')],
    ['bottom-center', N_('Bottom center')], ['bottom-left', N_('Bottom left')], ['bottom-right', N_('Bottom right')],
    ['panel-left', N_('Top bar, left (after Activities)')], ['panel-center-left', N_('Top bar, left of clock')],
    ['panel-center-right', N_('Top bar, right of clock')], ['panel-right', N_('Top bar, right (before system menu)')],
    ['panel-notch', N_('Top bar, around the clock (like the iPhone notch)')],
];

const SHAPES = [
    ['bars', N_('Bars')], ['spectrum', N_('Spectrum')], ['segments', N_('Segments')],
    ['solid', N_('Solid')], ['wave', N_('Wave')], ['ribbon', N_('Ribbon')],
];

const ART_SHAPES = [['auto', N_('Auto (round, rounded when expanded)')], ['circle', N_('Circle')], ['rounded', N_('Rounded square')], ['square', N_('Square')]];

const ART_BORDERS = [['none', N_('None')], ['subtle', N_('Subtle')], ['white', N_('White')], ['accent', N_('Visualizer color')]];

const STYLES = [['black', N_('Black')], ['glass', N_('Glass')]];

const EXPAND_ON = [['hover', N_('Hover')], ['click', N_('Click')], ['both', N_('Hover or click')]];

const NOTCH_MODES = [['full', N_('Full (tabs: music, calendar, focus…)')], ['basic', N_('Basic (music only, like before)')]];

const NOOK_TABS = [
    ['nook-calendar', N_('Calendar'), N_('Week events and the month')],
    ['nook-focus', N_('Focus'), N_('Pomodoro timer and to-dos')],
    ['nook-notifications', N_('Notifications'), N_('Clicking the clock opens them instead of the calendar menu')],
    ['nook-tray', N_('Files tray'), N_('Drop files on the notch to keep them for later')],
    ['nook-claude', N_('Claude Code'), N_('Approve or deny requests from the notch')],
];

const FEATURES = [
    ['show-volume', N_('Volume and brightness')],
    ['show-battery', N_('Charger')],
    ['show-recording', N_('Screen recording')],
    ['show-bluetooth', N_('Bluetooth devices')],
    ['show-progress', N_('Download and copy progress')],
];

export default class DynamicIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const _ = this.gettext.bind(this);
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: _('Position')});

        const position = new Adw.ComboRow({
            title: _('Location'),
            model: Gtk.StringList.new(POSITIONS.map(p => _(p[1]))),
            selected: Math.max(0, POSITIONS.findIndex(p => p[0] === settings.get_string('position'))),
        });
        position.connect('notify::selected', () => settings.set_string('position', POSITIONS[position.selected][0]));

        const margin = new Adw.SpinRow({
            title: _('Distance from edge'),
            subtitle: _('Pixels, not used in the top bar'),
            adjustment: new Gtk.Adjustment({lower: 0, upper: 300, step_increment: 1, page_increment: 10}),
        });
        settings.bind('margin', margin, 'value', Gio.SettingsBindFlags.DEFAULT);

        const width = new Adw.SpinRow({
            title: _('Width'),
            subtitle: _('Minimum width in pixels, 0 fits the content, below 0 makes the resting island tighter'),
            adjustment: new Gtk.Adjustment({lower: -10, upper: 800, step_increment: 1, page_increment: 10}),
        });
        settings.bind('width', width, 'value', Gio.SettingsBindFlags.DEFAULT);

        const textWidth = new Adw.SpinRow({
            title: _('Max text width'),
            subtitle: _('Longer titles are cut with an ellipsis, lower makes the island narrower'),
            adjustment: new Gtk.Adjustment({lower: 40, upper: 600, step_increment: 10, page_increment: 50}),
        });
        settings.bind('text-width', textWidth, 'value', Gio.SettingsBindFlags.DEFAULT);

        group.add(position);
        group.add(margin);
        const expandOn = new Adw.ComboRow({
            title: _('Open details on'),
            subtitle: _('With click, a second click opens the player'),
            model: Gtk.StringList.new(EXPAND_ON.map(p => _(p[1]))),
            selected: Math.max(0, EXPAND_ON.findIndex(p => p[0] === settings.get_string('expand-on'))),
        });
        expandOn.connect('notify::selected', () => settings.set_string('expand-on', EXPAND_ON[expandOn.selected][0]));

        const style = new Adw.ComboRow({
            title: _('Style'),
            subtitle: _('Glass is translucent; black looks like a real notch'),
            model: Gtk.StringList.new(STYLES.map(p => _(p[1]))),
            selected: Math.max(0, STYLES.findIndex(p => p[0] === settings.get_string('notch-style'))),
        });
        style.connect('notify::selected', () => settings.set_string('notch-style', STYLES[style.selected][0]));

        group.add(style);
        group.add(width);
        group.add(textWidth);
        group.add(expandOn);
        page.add(group);

        const cover = new Adw.PreferencesGroup({title: _('Cover art')});
        const artSize = new Adw.SpinRow({
            title: _('Size'),
            subtitle: _('Resting island, in pixels. Above 32 the island gets taller than the top bar'),
            adjustment: new Gtk.Adjustment({lower: 16, upper: 40, step_increment: 1, page_increment: 4}),
        });
        settings.bind('art-size', artSize, 'value', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artSize);
        const artSizeExpanded = new Adw.SpinRow({
            title: _('Expanded size'),
            subtitle: _('Details view, in pixels'),
            adjustment: new Gtk.Adjustment({lower: 32, upper: 120, step_increment: 2, page_increment: 8}),
        });
        settings.bind('art-size-expanded', artSizeExpanded, 'value', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artSizeExpanded);
        cover.add(this._choiceRow(settings, 'art-shape', _('Shape'), ART_SHAPES, _));
        cover.add(this._choiceRow(settings, 'art-border', _('Frame'), ART_BORDERS, _));
        const artCompact = new Adw.SwitchRow({title: _('Show when resting'), subtitle: _('Turn off for a narrower island')});
        settings.bind('art-compact', artCompact, 'active', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artCompact);
        const artSpin = new Adw.SwitchRow({title: _('Spin like a vinyl'), subtitle: _('Turns while playing, looks best with the circle shape')});
        settings.bind('art-spin', artSpin, 'active', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artSpin);
        page.add(cover);

        const visualizer = new Adw.PreferencesGroup({title: _('Music visualizer')});
        const shape = new Adw.ComboRow({
            title: _('Shape'),
            model: Gtk.StringList.new(SHAPES.map(p => _(p[1]))),
            selected: Math.max(0, SHAPES.findIndex(p => p[0] === settings.get_string('eq-style'))),
        });
        shape.connect('notify::selected', () => settings.set_string('eq-style', SHAPES[shape.selected][0]));
        visualizer.add(shape);

        const rgba = new Gdk.RGBA();
        rgba.parse(settings.get_string('accent-color'));
        const colorButton = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({with_alpha: false}),
            rgba,
            valign: Gtk.Align.CENTER,
        });
        colorButton.connect('notify::rgba', () => {
            const {red, green, blue} = colorButton.rgba;
            settings.set_string('accent-color', `#${[red, green, blue].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`);
        });
        settings.connect('changed::accent-color', () => {
            const color = new Gdk.RGBA();
            color.parse(settings.get_string('accent-color'));
            colorButton.rgba = color;
        });
        const reset = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: _('Back to orange'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        reset.connect('clicked', () => settings.reset('accent-color'));
        const color = new Adw.ActionRow({title: _('Color')});
        color.add_suffix(reset);
        color.add_suffix(colorButton);
        visualizer.add(color);
        page.add(visualizer);

        const notch = new Adw.PreferencesGroup({title: _('Notch'), description: _('With the location set to around the clock')});
        const mode = this._choiceRow(settings, 'notch-mode', _('Mode'), NOTCH_MODES, _);
        notch.add(mode);
        for (const [key, title, subtitle] of NOOK_TABS) {
            const row = new Adw.SwitchRow({title: _(title), subtitle: _(subtitle)});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            // Tabs only exist in full mode
            const sync = () => (row.sensitive = settings.get_string('notch-mode') === 'full');
            settings.connect('changed::notch-mode', sync);
            sync();
            notch.add(row);
        }
        page.add(notch);

        const features = new Adw.PreferencesGroup({title: _('Show in island')});
        for (const [key, title] of FEATURES) {
            const row = new Adw.SwitchRow({title: _(title)});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            features.add(row);
        }
        page.add(features);
        window.add(page);
    }

    _choiceRow(settings, key, title, choices, _) {
        const row = new Adw.ComboRow({
            title,
            model: Gtk.StringList.new(choices.map(p => _(p[1]))),
            selected: Math.max(0, choices.findIndex(p => p[0] === settings.get_string(key))),
        });
        row.connect('notify::selected', () => settings.set_string(key, choices[row.selected][0]));
        return row;
    }
}
