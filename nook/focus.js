import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const ORANGE = '#ff9f0a';
const N_ = s => s;
const MODES = {focus: [N_('Focus'), 'focus-minutes', 5, 90], break: [N_('Break'), 'break-minutes', 1, 30]};
const MAX_TODOS = 5;

const mmss = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function iconButton(iconName, styleClass, callback, accessibleName) {
    const button = new St.Button({style_class: styleClass, accessible_name: accessibleName, child: new St.Icon({icon_name: iconName})});
    button.connect('clicked', callback);
    return button;
}

function setChecked(actor, checked) {
    if (checked)
        actor.add_style_pseudo_class('checked');
    else
        actor.remove_style_pseudo_class('checked');
}

const PX_PER_MINUTE = 9;
const [OR, OG, OB] = [1, 0.624, 0.039];

// Minute ruler centered on the current length: drag it or scroll over it to change the length
const Ruler = GObject.registerClass(
class Ruler extends St.DrawingArea {
    _init(onChange) {
        super._init({style_class: 'di-timer-ruler', reactive: true, x_expand: true});
        this._value = 0;
        this._dragX = null;
        this.connect('repaint', () => this._draw());
        this.connect('scroll-event', (actor, event) => {
            const direction = event.get_scroll_direction();
            if (direction === Clutter.ScrollDirection.UP || direction === Clutter.ScrollDirection.LEFT)
                onChange(this._value - 1);
            else if (direction === Clutter.ScrollDirection.DOWN || direction === Clutter.ScrollDirection.RIGHT)
                onChange(this._value + 1);
            return Clutter.EVENT_STOP;
        });
        this.connect('button-press-event', (actor, event) => {
            this._dragX = event.get_coords()[0];
            this._dragValue = this._value;
            return Clutter.EVENT_STOP;
        });
        this.connect('motion-event', (actor, event) => {
            if (this._dragX === null)
                return Clutter.EVENT_PROPAGATE;
            // The release can land outside the ruler, so a motion without the button ends the drag
            if (!(event.get_state() & Clutter.ModifierType.BUTTON1_MASK)) {
                this._dragX = null;
                return Clutter.EVENT_PROPAGATE;
            }
            onChange(Math.round(this._dragValue - (event.get_coords()[0] - this._dragX) / PX_PER_MINUTE));
            return Clutter.EVENT_STOP;
        });
        this.connect('button-release-event', () => {
            this._dragX = null;
            return Clutter.EVENT_STOP;
        });
    }

    setValue(value) {
        if (value === this._value)
            return;
        this._value = value;
        this.queue_repaint();
    }

    _draw() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        const mid = Math.round(width / 2) + 0.5;
        cr.selectFontFace('Sans', Cairo.FontSlant.NORMAL, Cairo.FontWeight.NORMAL);
        cr.setFontSize(9);
        cr.setLineWidth(1.5);
        const reach = Math.floor(mid / PX_PER_MINUTE);
        for (let minute = Math.max(0, this._value - reach); minute <= this._value + reach; minute++) {
            const x = mid + (minute - this._value) * PX_PER_MINUTE;
            // Ticks fade toward the edges
            const fade = 1 - Math.abs(x - mid) / mid;
            const major = minute % 5 === 0;
            if (major) {
                const text = String(minute);
                cr.setSourceRGBA(1, 1, 1, 0.45 * fade);
                cr.moveTo(x - cr.textExtents(text).width / 2, 9);
                cr.showText(text);
            }
            if (minute <= this._value)
                cr.setSourceRGBA(OR, OG, OB, fade);
            else
                cr.setSourceRGBA(1, 1, 1, 0.3 * fade);
            cr.moveTo(x, major ? 14 : 18);
            cr.lineTo(x, height - 8);
            cr.stroke();
        }
        cr.setSourceRGBA(1, 1, 1, 1);
        cr.setLineWidth(2);
        cr.moveTo(mid, 12);
        cr.lineTo(mid, height - 7);
        cr.stroke();
        cr.setSourceRGBA(OR, OG, OB, 1);
        cr.moveTo(mid - 4, height);
        cr.lineTo(mid + 4, height);
        cr.lineTo(mid, height - 6);
        cr.fill();
        cr.$dispose();
    }
});

// Pomodoro timer on the left, to-do list on the right. The timer keeps running with the nook closed
// and shows its countdown as an indicator chip on the notch.
export const FocusView = GObject.registerClass(
class FocusView extends St.BoxLayout {
    _init(island, settings) {
        super._init({style_class: 'di-focus'});
        this._island = island;
        this._settings = settings;
        this._gettext = island._gettext ?? (s => s);
        this._mode = 'focus';
        this._remaining = this._minutes() * 60;
        this._endAt = 0;
        this._tickId = 0;
        this._grab = null;

        this.add_child(this._buildTimer());
        this.add_child(this._buildTodos());
        this._syncTimer();
        this._buildList();
        settings.connectObject('changed::todos', () => this._buildList(), this);
        this.connect('destroy', () => {
            this._endEdit(false);
            if (this._tickId)
                GLib.source_remove(this._tickId);
            settings.disconnectObject(this);
        });
    }

    // ---- timer

    _buildTimer() {
        const _ = this._gettext;
        const box = new St.BoxLayout({style_class: 'di-timer', y_align: Clutter.ActorAlign.CENTER});
        box.layout_manager.orientation = Clutter.Orientation.VERTICAL;

        // Mode switch and minute ruler, only while the timer is idle
        this._setup = new St.BoxLayout({style_class: 'di-timer-setup'});
        this._setup.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        const modes = new St.BoxLayout({style_class: 'di-timer-modes', x_align: Clutter.ActorAlign.CENTER});
        this._modeButtons = {};
        for (const [key, [title]] of Object.entries(MODES)) {
            const button = new St.Button({style_class: 'di-timer-mode', label: _(title)});
            button.connect('clicked', () => this._setMode(key));
            modes.add_child(button);
            this._modeButtons[key] = button;
        }
        this._setup.add_child(modes);
        this._ruler = new Ruler(minutes => this._setMinutes(minutes));
        this._setup.add_child(this._ruler);
        box.add_child(this._setup);

        const row = new St.BoxLayout({style_class: 'di-timer-row', x_align: Clutter.ActorAlign.CENTER});
        this._startButton = new St.Button({style_class: 'di-timer-start', label: _('Start Timer'), y_align: Clutter.ActorAlign.CENTER});
        this._startButton.connect('clicked', () => this._start());
        // shortcut: the sound choice lives only until the shell restarts, add a setting if people ask for it
        this._sound = true;
        this._soundButton = iconButton('audio-volume-high-symbolic', 'di-timer-round di-timer-sound', () => {
            this._sound = !this._sound;
            this._syncTimer();
        }, _('Sound when the timer ends'));
        this._pauseButton = iconButton('media-playback-pause-symbolic', 'di-timer-round di-timer-pause',
            () => this._tickId ? this._pause() : this._start(), _('Pause'));
        this._stopButton = iconButton('window-close-symbolic', 'di-timer-round', () => this._reset(), _('Stop'));
        for (const button of [this._startButton, this._soundButton, this._pauseButton, this._stopButton])
            row.add_child(button);
        for (const button of [this._soundButton, this._pauseButton, this._stopButton])
            button.y_align = Clutter.ActorAlign.CENTER;

        const clock = new St.BoxLayout({style_class: 'di-timer-clock', y_align: Clutter.ActorAlign.CENTER});
        clock.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._time = new St.Label({style_class: 'di-timer-time', x_align: Clutter.ActorAlign.END});
        this._modeLabel = new St.Label({style_class: 'di-timer-mode-label', x_align: Clutter.ActorAlign.END});
        clock.add_child(this._time);
        clock.add_child(this._modeLabel);
        row.add_child(clock);
        box.add_child(row);
        return box;
    }

    _minutes() {
        return this._settings.get_int(MODES[this._mode][1]);
    }

    get running() {
        return !!this._tickId;
    }

    _setMode(mode) {
        if (this._tickId)
            return;
        this._mode = mode;
        this._remaining = this._minutes() * 60;
        this._syncTimer();
    }

    _setMinutes(minutes) {
        const [, key, min, max] = MODES[this._mode];
        this._settings.set_int(key, Math.max(min, Math.min(max, minutes)));
        this._remaining = this._minutes() * 60;
        this._syncTimer();
    }

    _start() {
        // Monotonic end time: a slow or suspended main loop can't make the timer drift
        this._endAt = GLib.get_monotonic_time() + this._remaining * 1e6;
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => this._tick());
        this._syncTimer();
    }

    _pause() {
        GLib.source_remove(this._tickId);
        this._tickId = 0;
        this._syncTimer();
    }

    _reset() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        this._remaining = this._minutes() * 60;
        this._syncTimer();
    }

    _tick() {
        const left = Math.max(0, Math.ceil((this._endAt - GLib.get_monotonic_time()) / 1e6));
        if (left !== this._remaining) {
            this._remaining = left;
            this._syncTimer();
        }
        if (left > 0)
            return GLib.SOURCE_CONTINUE;
        const _ = this._gettext;
        this._tickId = 0;
        const finished = this._mode;
        this._setMode(finished === 'focus' ? 'break' : 'focus');
        if (this._sound)
            global.display.get_sound_player().play_from_theme('complete', _('Timer finished'), null);
        this._island.toast('alarm-symbolic', finished === 'focus' ? _('Focus done · time for a break') : _('Break over · back to focus'),
            {color: ORANGE, duration: 4000});
        return GLib.SOURCE_REMOVE;
    }

    _syncTimer() {
        const _ = this._gettext;
        const running = !!this._tickId;
        const full = this._minutes() * 60;
        const active = running || this._remaining < full;
        this._time.text = mmss(this._remaining);
        this._setup.visible = this._startButton.visible = this._soundButton.visible = !active;
        this._pauseButton.visible = this._stopButton.visible = this._modeLabel.visible = active;
        this._pauseButton.child.icon_name = running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._pauseButton.accessible_name = running ? _('Pause') : _('Resume');
        this._soundButton.child.icon_name = this._sound ? 'audio-volume-high-symbolic' : 'audio-volume-muted-symbolic';
        setChecked(this._soundButton, this._sound);
        setChecked(this._time, active);
        this._modeLabel.text = _(MODES[this._mode][0]);
        this._ruler.setValue(this._minutes());
        for (const [key, button] of Object.entries(this._modeButtons))
            setChecked(button, key === this._mode);
        // Live countdown with a progress ring on the notch while it runs
        this._island.setIndicator('focus', running
            ? {progress: 1 - this._remaining / full, text: mmss(this._remaining), color: ORANGE} : null);
    }

    // ---- to-dos, stored as "0|text" / "1|text" (done) in the todos setting

    _buildTodos() {
        const _ = this._gettext;
        const box = new St.BoxLayout({style_class: 'di-todos', x_expand: true});
        box.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        const header = new St.BoxLayout({style_class: 'di-todos-header'});
        header.add_child(new St.Label({text: _('To-dos'), x_expand: true, style_class: 'di-todos-title'}));
        this._count = new St.Label({style_class: 'di-todos-count'});
        header.add_child(this._count);
        box.add_child(header);
        this._list = new St.BoxLayout({style_class: 'di-todos-list'});
        this._list.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        box.add_child(this._list);

        this._addButton = new St.Button({style_class: 'di-todos-add', label: _('+  Add a task'), x_align: Clutter.ActorAlign.START});
        this._addButton.connect('clicked', () => this._startEdit());
        this._entry = new St.Entry({style_class: 'di-todos-entry', hint_text: _('New task'), visible: false, can_focus: true});
        this._entry.clutter_text.connect('activate', () => this._endEdit(true));
        this._entry.clutter_text.connect('key-press-event', (actor, event) => {
            if (event.get_key_symbol() !== Clutter.KEY_Escape)
                return Clutter.EVENT_PROPAGATE;
            this._endEdit(false);
            return Clutter.EVENT_STOP;
        });
        box.add_child(this._addButton);
        box.add_child(this._entry);
        return box;
    }

    _todos() {
        return this._settings.get_strv('todos').map(raw => ({done: raw.startsWith('1|'), text: raw.slice(2)}));
    }

    _saveTodos(todos) {
        this._settings.set_strv('todos', todos.map(todo => `${todo.done ? 1 : 0}|${todo.text}`));
    }

    _buildList() {
        this._list.destroy_all_children();
        const todos = this._todos();
        const open = todos.filter(todo => !todo.done).length;
        this._count.text = open ? String(open) : '';
        // Open tasks first, then the done ones, as many as fit
        const order = todos.map((todo, index) => ({...todo, index})).sort((a, b) => a.done - b.done).slice(0, MAX_TODOS);
        for (const todo of order)
            this._list.add_child(this._row(todo));
        const _ = this._gettext;
        if (!todos.length)
            this._list.add_child(new St.Label({style_class: 'di-todos-empty', text: _('Nothing to do')}));
    }

    _row({done, text, index}) {
        const _ = this._gettext;
        const row = new St.BoxLayout({style_class: 'di-todo', track_hover: true, reactive: true});
        const check = new St.Button({
            style_class: done ? 'di-todo-check di-todo-done' : 'di-todo-check',
            accessible_name: done ? _('Mark as not done') : _('Mark as done'),
            child: new St.Icon({icon_name: 'object-select-symbolic', opacity: done ? 255 : 0}),
        });
        check.connect('clicked', () => {
            const todos = this._todos();
            todos[index].done = !todos[index].done;
            this._saveTodos(todos);
        });
        const label = new St.Label({style_class: done ? 'di-todo-text di-todo-text-done' : 'di-todo-text', text, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const remove = iconButton('window-close-symbolic', 'di-todo-remove', () => {
            const todos = this._todos();
            todos.splice(index, 1);
            this._saveTodos(todos);
        }, _('Remove task'));
        remove.opacity = 0;
        row.connect('notify::hover', () => (remove.opacity = row.hover ? 255 : 0));
        row.add_child(check);
        row.add_child(label);
        row.add_child(remove);
        return row;
    }

    // Typing needs a modal grab: without it the keyboard stays with the focused window
    get editing() {
        return !!this._grab;
    }

    _startEdit() {
        if (this._grab)
            return;
        this._grab = Main.pushModal(this, {actionMode: Shell.ActionMode.POPUP});
        this._addButton.visible = false;
        this._entry.visible = true;
        this._entry.text = '';
        this._entry.grab_key_focus();
        // A click outside the view ends the edit, keeping what was typed
        this._captureId = this.connect('captured-event', (actor, event) => {
            if (event.type() === Clutter.EventType.BUTTON_PRESS && !this._contains(event))
                this._endEdit(true);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _contains(event) {
        const [x, y] = event.get_coords();
        const [ax, ay] = this.get_transformed_position();
        const [w, h] = this.get_transformed_size();
        return x >= ax && x < ax + w && y >= ay && y < ay + h;
    }

    _endEdit(save) {
        if (!this._grab)
            return;
        const text = this._entry.text.trim();
        this.disconnect(this._captureId);
        Main.popModal(this._grab);
        this._grab = null;
        this._entry.visible = false;
        this._addButton.visible = true;
        if (save && text)
            this._saveTodos([...this._todos(), {done: false, text: text.replace(/\n/g, ' ')}]);
    }

    onClosed() {
        this._endEdit(true);
    }
});
