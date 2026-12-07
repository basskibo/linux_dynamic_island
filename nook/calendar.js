import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';

const AGENDA_DAYS = 7;
const MAX_EVENTS = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

const startOfDay = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const time = date => date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
const label = (styleClass, text) => new St.Label({style_class: styleClass, text});

// Agenda for the coming week on the left, month grid on the right.
// Events come from the shell's calendar server (GNOME Calendar, Evolution, Online Accounts).
export const CalendarView = GObject.registerClass(
class CalendarView extends St.BoxLayout {
    _init(gettext = s => s) {
        super._init({style_class: 'di-calendar'});
        this._gettext = gettext;
        this._agenda = new St.BoxLayout({style_class: 'di-agenda'});
        this._agenda.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._month = new St.BoxLayout({style_class: 'di-month'});
        this._month.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this.add_child(this._agenda);
        this.add_child(this._month);
        this._source = null;
        this.connect('destroy', () => this._source?.destroy());
    }

    // The calendar server only starts once someone looks at the calendar
    onShown() {
        if (!this._source) {
            this._source = new Calendar.DBusEventSource();
            this._source.connect('changed', () => this._rebuild());
        }
        const today = startOfDay(new Date());
        const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
        const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 1);
        const agendaEnd = addDays(today, AGENDA_DAYS);
        this._source.requestRange(monthStart, agendaEnd > monthEnd ? agendaEnd : monthEnd);
        this._rebuild();
    }

    _rebuild() {
        this._buildAgenda();
        this._buildMonth();
    }

    _buildAgenda() {
        const _ = this._gettext;
        this._agenda.destroy_all_children();
        const now = new Date();
        const today = startOfDay(now);
        const header = new St.BoxLayout({style_class: 'di-agenda-header'});
        header.add_child(label('di-agenda-weekday', now.toLocaleDateString([], {weekday: 'short'}).toUpperCase()));
        header.add_child(label('di-agenda-day', String(now.getDate())));
        header.add_child(label('di-agenda-week', _('W%d', GLib.DateTime.new_now_local().get_week_of_year())));
        this._agenda.add_child(header);

        let shown = 0;
        for (let d = 0; d < AGENDA_DAYS && shown < MAX_EVENTS; d++) {
            const begin = addDays(today, d);
            // Today: only what hasn't ended yet
            const events = this._source.getEvents(d ? begin : now, addDays(today, d + 1));
            if (!events.length)
                continue;
            if (d)
                this._agenda.add_child(label('di-agenda-date', begin.toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'}).toUpperCase()));
            for (const event of events.slice(0, MAX_EVENTS - shown)) {
                this._agenda.add_child(this._card(event));
                shown++;
            }
        }
        if (!shown)
            this._agenda.add_child(label('di-agenda-empty', _('No events this week')));
    }

    _card(event) {
        const _ = this._gettext;
        const card = new St.BoxLayout({style_class: 'di-event'});
        card.add_child(new St.Widget({style_class: 'di-event-bar'}));
        const text = new St.BoxLayout({x_expand: true});
        text.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        const summary = label('di-event-summary', event.summary);
        summary.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        text.add_child(summary);
        const allDay = event.end - event.date >= DAY_MS && event.date.getHours() === 0 && event.date.getMinutes() === 0;
        text.add_child(label('di-event-time', allDay ? _('All day') : `${time(event.date)} – ${time(event.end)}`));
        card.add_child(text);
        return card;
    }

    _buildMonth() {
        this._month.destroy_all_children();
        const today = startOfDay(new Date());
        const title = label('di-month-title', today.toLocaleDateString([], {month: 'short'}).toUpperCase());
        title.x_align = Clutter.ActorAlign.END;
        this._month.add_child(title);

        const layout = new Clutter.GridLayout();
        const grid = new St.Widget({style_class: 'di-month-grid', layout_manager: layout});
        layout.set_column_homogeneous(true);
        this._month.add_child(grid);
        const weekStart = Shell.util_get_week_start();
        // Weekday initials from a known Sunday (2023-01-01)
        for (let col = 0; col < 7; col++) {
            const name = new Date(2023, 0, 1 + (weekStart + col) % 7).toLocaleDateString([], {weekday: 'narrow'});
            layout.attach(label('di-month-weekday', name), col, 0, 1, 1);
        }
        const first = new Date(today.getFullYear(), today.getMonth(), 1);
        const offset = (first.getDay() - weekStart + 7) % 7;
        const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
        for (let day = 1; day <= days; day++) {
            const date = new Date(today.getFullYear(), today.getMonth(), day);
            const cell = new St.BoxLayout({style_class: 'di-month-cell'});
            cell.layout_manager.orientation = Clutter.Orientation.VERTICAL;
            const num = label(date.getTime() === today.getTime() ? 'di-month-day di-month-today' : 'di-month-day', String(day));
            num.x_align = Clutter.ActorAlign.CENTER;
            cell.add_child(num);
            const dot = new St.Widget({style_class: 'di-month-dot', x_align: Clutter.ActorAlign.CENTER});
            dot.opacity = this._source.hasEvents(date) ? 255 : 0;
            cell.add_child(dot);
            const index = offset + day - 1;
            layout.attach(cell, index % 7, 1 + Math.floor(index / 7), 1, 1);
        }
    }
});
