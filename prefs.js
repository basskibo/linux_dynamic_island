import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const IDLE_CONTENTS = [
    ['empty', 'Empty pill'],
    ['clock', 'Clock (HH:MM)'],
    ['icon', 'Minimal icon'],
];

const IDLE_PANEL_ITEMS = [
    ['idle-expand-clock', 'Clock and date'],
    ['idle-expand-icon', 'Minimal icon'],
    ['idle-expand-battery', 'Battery status', 'Automatically hidden on desktops without a battery'],
    ['idle-expand-bluetooth', 'Bluetooth summary'],
];

const POSITIONS = [
    ['top-center', 'Top center'], ['top-left', 'Top left'], ['top-right', 'Top right'],
    ['bottom-center', 'Bottom center'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right'],
    ['panel-left', 'Top bar, left (after Activities)'], ['panel-center-left', 'Top bar, left of clock'],
    ['panel-center-right', 'Top bar, right of clock'], ['panel-right', 'Top bar, right (before system menu)'],
    ['panel-notch', 'Top bar, around the clock (like the iPhone notch)'],
];

const SHAPES = [
    ['bars', 'Bars'], ['spectrum', 'Spectrum'], ['segments', 'Segments'],
    ['solid', 'Solid'], ['wave', 'Wave'], ['ribbon', 'Ribbon'],
];

const ART_SHAPES = [['auto', 'Auto (round, rounded when expanded)'], ['circle', 'Circle'], ['rounded', 'Rounded square'], ['square', 'Square']];

const ART_BORDERS = [['none', 'None'], ['subtle', 'Subtle'], ['white', 'White'], ['accent', 'Visualizer color']];

const STYLES = [['black', 'Black'], ['glass', 'Glass']];

const EXPAND_ON = [['hover', 'Hover'], ['click', 'Click'], ['both', 'Hover or click']];

const NOTCH_MODES = [['full', 'Full (tabs: music, calendar, focus…)'], ['basic', 'Basic (music only, like before)']];

const NOOK_TABS = [
    ['nook-calendar', 'Calendar', 'Week events and the month'],
    ['nook-focus', 'Focus', 'Pomodoro timer and to-dos'],
    ['nook-notifications', 'Notifications', 'Clicking the clock opens them instead of the calendar menu'],
    ['nook-tray', 'Files tray', 'Drop files on the notch to keep them for later'],
    ['nook-claude', 'Claude Code', 'Approve or deny requests from the notch'],
];

const FEATURES = [
    ['show-volume', 'Volume and brightness'],
    ['show-battery', 'Charger'],
    ['show-recording', 'Screen recording'],
    ['show-bluetooth', 'Bluetooth devices'],
    ['show-progress', 'Download and copy progress'],
];

export default class DynamicIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: 'Position'});

        const position = new Adw.ComboRow({
            title: 'Location',
            model: Gtk.StringList.new(POSITIONS.map(p => p[1])),
            selected: Math.max(0, POSITIONS.findIndex(p => p[0] === settings.get_string('position'))),
        });
        position.connect('notify::selected', () => settings.set_string('position', POSITIONS[position.selected][0]));

        const margin = new Adw.SpinRow({
            title: 'Distance from edge',
            subtitle: 'Pixels, not used in the top bar',
            adjustment: new Gtk.Adjustment({lower: 0, upper: 300, step_increment: 1, page_increment: 10}),
        });
        settings.bind('margin', margin, 'value', Gio.SettingsBindFlags.DEFAULT);

        const width = new Adw.SpinRow({
            title: 'Width',
            subtitle: 'Minimum width in pixels, 0 fits the content, below 0 makes the resting island tighter',
            adjustment: new Gtk.Adjustment({lower: -10, upper: 800, step_increment: 1, page_increment: 10}),
        });
        settings.bind('width', width, 'value', Gio.SettingsBindFlags.DEFAULT);

        const textWidth = new Adw.SpinRow({
            title: 'Max text width',
            subtitle: 'Longer titles are cut with an ellipsis, lower makes the island narrower',
            adjustment: new Gtk.Adjustment({lower: 40, upper: 600, step_increment: 10, page_increment: 50}),
        });
        settings.bind('text-width', textWidth, 'value', Gio.SettingsBindFlags.DEFAULT);

        group.add(position);
        group.add(margin);
        const expandOn = new Adw.ComboRow({
            title: 'Open details on',
            subtitle: 'With click, a second click opens the player',
            model: Gtk.StringList.new(EXPAND_ON.map(p => p[1])),
            selected: Math.max(0, EXPAND_ON.findIndex(p => p[0] === settings.get_string('expand-on'))),
        });
        expandOn.connect('notify::selected', () => settings.set_string('expand-on', EXPAND_ON[expandOn.selected][0]));

        const style = new Adw.ComboRow({
            title: 'Style',
            subtitle: 'Glass is translucent; black looks like a real notch',
            model: Gtk.StringList.new(STYLES.map(p => p[1])),
            selected: Math.max(0, STYLES.findIndex(p => p[0] === settings.get_string('notch-style'))),
        });
        style.connect('notify::selected', () => settings.set_string('notch-style', STYLES[style.selected][0]));

        group.add(style);
        group.add(width);
        group.add(textWidth);
        group.add(expandOn);
        page.add(group);

        const cover = new Adw.PreferencesGroup({title: 'Cover art'});
        const artSize = new Adw.SpinRow({
            title: 'Size',
            subtitle: 'Resting island, in pixels. Above 32 the island gets taller than the top bar',
            adjustment: new Gtk.Adjustment({lower: 16, upper: 40, step_increment: 1, page_increment: 4}),
        });
        settings.bind('art-size', artSize, 'value', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artSize);
        const artSizeExpanded = new Adw.SpinRow({
            title: 'Expanded size',
            subtitle: 'Details view, in pixels',
            adjustment: new Gtk.Adjustment({lower: 32, upper: 120, step_increment: 2, page_increment: 8}),
        });
        settings.bind('art-size-expanded', artSizeExpanded, 'value', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artSizeExpanded);
        cover.add(this._choiceRow(settings, 'art-shape', 'Shape', ART_SHAPES));
        cover.add(this._choiceRow(settings, 'art-border', 'Frame', ART_BORDERS));
        const artCompact = new Adw.SwitchRow({title: 'Show when resting', subtitle: 'Turn off for a narrower island'});
        settings.bind('art-compact', artCompact, 'active', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artCompact);
        const artSpin = new Adw.SwitchRow({title: 'Spin like a vinyl', subtitle: 'Turns while playing, looks best with the circle shape'});
        settings.bind('art-spin', artSpin, 'active', Gio.SettingsBindFlags.DEFAULT);
        cover.add(artSpin);
        page.add(cover);

        const visualizer = new Adw.PreferencesGroup({title: 'Music visualizer'});
        const shape = new Adw.ComboRow({
            title: 'Shape',
            model: Gtk.StringList.new(SHAPES.map(p => p[1])),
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
            tooltip_text: 'Back to orange',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        reset.connect('clicked', () => settings.reset('accent-color'));
        const color = new Adw.ActionRow({title: 'Color'});
        color.add_suffix(reset);
        color.add_suffix(colorButton);
        visualizer.add(color);
        page.add(visualizer);

        const notch = new Adw.PreferencesGroup({title: 'Notch', description: 'With the location set to around the clock'});
        const mode = this._choiceRow(settings, 'notch-mode', 'Mode', NOTCH_MODES);
        notch.add(mode);
        for (const [key, title, subtitle] of NOOK_TABS) {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            // Tabs only exist in full mode
            const sync = () => (row.sensitive = settings.get_string('notch-mode') === 'full');
            settings.connect('changed::notch-mode', sync);
            sync();
            notch.add(row);
        }
        page.add(notch);

        const idle = new Adw.PreferencesGroup({
            title: 'Idle pill',
            description: 'Keep a compact pill visible when nothing is active (outside full notch mode)',
        });
        const alwaysVisible = new Adw.SwitchRow({
            title: 'Always visible',
            subtitle: 'Keep the island on screen as a compact pill even when idle',
        });
        settings.bind('always-visible', alwaysVisible, 'active', Gio.SettingsBindFlags.DEFAULT);
        idle.add(alwaysVisible);
        const idleContent = this._choiceRow(settings, 'idle-content', 'Idle content', IDLE_CONTENTS);
        settings.bind('always-visible', idleContent, 'sensitive', Gio.SettingsBindFlags.GET);
        idle.add(idleContent);
        for (const [key, title, subtitle] of IDLE_PANEL_ITEMS) {
            const row = new Adw.SwitchRow(subtitle ? {title, subtitle} : {title});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            settings.bind('always-visible', row, 'sensitive', Gio.SettingsBindFlags.GET);
            idle.add(row);
        }
        page.add(idle);

        const features = new Adw.PreferencesGroup({title: 'Show in island'});
        for (const [key, title] of FEATURES) {
            const row = new Adw.SwitchRow({title});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            features.add(row);
        }
        page.add(features);
        window.add(page);
    }

    _choiceRow(settings, key, title, choices) {
        const row = new Adw.ComboRow({
            title,
            model: Gtk.StringList.new(choices.map(p => p[1])),
            selected: Math.max(0, choices.findIndex(p => p[0] === settings.get_string(key))),
        });
        row.connect('notify::selected', () => settings.set_string(key, choices[row.selected][0]));
        return row;
    }
}
