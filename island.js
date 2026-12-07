import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {Nook} from './nook.js';

const BAR_W = 170;
const ART_MAX_BYTES = 10 * 1024 * 1024;
const SPACING = 12;

const ART_RADIUS = {
    circle: size => size / 2,
    rounded: size => size / 4,
    square: () => 0,
};

// Resting and expanded layouts from the settings. padding is [top, right, bottom, left].
// A negative width tightens the resting island (less padding and spacing), handy around the clock.
function buildLayouts(settings) {
    const tighten = Math.max(0, -settings.get_int('width'));
    const shape = settings.get_string('art-shape');
    const radius = (size, auto) => (ART_RADIUS[shape] ?? auto)(size);
    const small = settings.get_int('art-size');
    const big = settings.get_int('art-size-expanded');
    const panelPad = Math.max(0, 3 - (small - 26) / 2);
    const compact = {
        radius: small / 2 + 5,
        padding: [5, Math.max(0, 14 - tighten), 5, 5],
        spacing: Math.max(0, SPACING - tighten),
        artSize: small,
        artRadius: radius(small, ART_RADIUS.circle),
    };
    return {
        compact,
        // Slimmer resting island so it fits inside the top bar, a bigger cover eats into the padding first
        panelCompact: {...compact, padding: [panelPad, Math.max(0, 12 - tighten), panelPad, 3]},
        expanded: {radius: 30, padding: [12, 16, 12, 12], spacing: SPACING, artSize: big, artRadius: radius(big, ART_RADIUS.rounded), expanded: true},
    };
}

const ART_BORDER = {
    subtle: () => '1px solid rgba(255,255,255,0.3)',
    white: () => '2px solid #fff',
    accent: settings => `2px solid ${settings.get_string('accent-color')}`,
};

// Top bar positions: [panel box, index in box, which way the expanded island grows (0 right, 1 left)].
// 'panel-notch' wraps around the clock like the iPhone island around the camera.
const PANEL_SLOTS = {
    'panel-notch': ['_centerBox', 0, null],
    'panel-left': ['_leftBox', -1, 0],
    'panel-center-left': ['_centerBox', 0, 1],
    'panel-center-right': ['_centerBox', -1, 0],
    'panel-right': ['_rightBox', 0, 1],
};

// Damped spring (response 0.45s, damping 0.78 → ~2% overshoot), t in seconds → progress
const OMEGA = 2 * Math.PI / 0.45;
const ZETA = 0.78;
const OMEGA_D = OMEGA * Math.sqrt(1 - ZETA * ZETA);
const spring = t => 1 - Math.exp(-ZETA * OMEGA * t) * (Math.cos(OMEGA_D * t) + ZETA * OMEGA / OMEGA_D * Math.sin(OMEGA_D * t));
const lerp = (a, b, p) => a + (b - a) * p;

// Visualizer size per shape; levels animate toward random targets while playing
const EQ_WIDTH = {bars: 21, spectrum: 30, segments: 23, solid: 30, wave: 30, ribbon: 30};
const EQ_HEIGHT = 18;
const EQ_LEVELS = 8;

const ICONS = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('icons');
const icon = name => new Gio.FileIcon({file: ICONS.get_child(`${name}.svg`)});

// Gradient for the accent: the top is shifted toward yellow and lighter, so #ff6a00 gives the original #ffc24a → #ff6a00
function accentGradient(hex) {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, b] = rgb;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    const h = !d ? 0 : max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const hue = (h * 60 + 15 + 360) % 360, light = Math.min(l + 0.14, 0.9);
    const a = s * Math.min(light, 1 - light);
    const k = n => (n + hue / 30) % 12;
    return [[0, 8, 4].map(n => light - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))), rgb];
}

function roundedRect(cr, x, y, w, h) {
    const r = Math.min(w, h) / 2;
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

function drawRing(area, progress, color) {
    const cr = area.get_context();
    const [width, height] = area.get_surface_size();
    const radius = Math.min(width, height) / 2 - 1.5;
    // #rrggbb only; Clutter.Color is gone since GNOME 47
    const [r, g, b] = [1, 3, 5].map(i => parseInt((color ?? '#ffffff').slice(i, i + 2), 16) / 255);
    cr.setLineWidth(2.5);
    cr.setSourceRGBA(r, g, b, 0.25);
    cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
    cr.stroke();
    cr.setSourceRGBA(r, g, b, 1);
    cr.arc(width / 2, height / 2, radius, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.max(0.001, progress));
    cr.stroke();
    cr.$dispose();
}

const toGicon = icon => typeof icon === 'string' ? new Gio.ThemedIcon({name: icon}) : icon;

// Compact system volume control (mute toggle, draggable/scrollable track, percentage)
const VolumeRow = GObject.registerClass(
class VolumeRow extends St.BoxLayout {
    _init(onDragChanged) {
        super._init({
            style_class: 'di-volume-row',
            reactive: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            text_direction: Clutter.TextDirection.LTR,
        });
        this._onDragChanged = onDragChanged;
        this._destroyed = false;
        this._fillIdleId = 0;
        this._level = 0;
        this._muted = false;
        this._lastNonZero = 0.5;
        this._iconName = 'volume-2';
        this._dragging = false;
        this._grabActor = null;
        this._grab = null;
        this._eventId = 0;
        this._mixerControl = null;
        this._mixerStream = null;

        this.connect('button-release-event', () => Clutter.EVENT_STOP);
        this.connect('scroll-event', (_actor, event) => this._onScroll(event));
        this.connect('destroy', () => this._onDestroy());

        this._icon = new St.Icon({gicon: icon('volume-2')});
        this._muteBtn = new St.Button({
            style_class: 'di-vol-btn',
            reactive: true,
            can_focus: false,
            accessible_name: 'Mute',
            y_align: Clutter.ActorAlign.CENTER,
            child: this._icon,
        });
        this._muteBtn.connect('clicked', () => this._toggleMute());

        this._hitArea = new St.Widget({
            reactive: true,
            track_hover: true,
            accessible_name: 'Volume',
            x_expand: true,
            height: 22,
            y_align: Clutter.ActorAlign.CENTER,
            text_direction: Clutter.TextDirection.LTR,
            layout_manager: new Clutter.BinLayout(),
        });
        this._track = new St.BoxLayout({
            style_class: 'di-vol-track',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            height: 6,
            y_align: Clutter.ActorAlign.CENTER,
            clip_to_allocation: true,
            text_direction: Clutter.TextDirection.LTR,
        });
        this._fill = new St.Widget({
            style_class: 'di-vol-fill',
            x_expand: false,
            y_expand: true,
            width: 0,
        });
        this._track.add_child(this._fill);
        this._hitArea.add_child(this._track);

        this._track.connect('notify::width', () => this._scheduleFillSync());
        this._track.connect('notify::mapped', () => this._scheduleFillSync());
        this._hitArea.connect('notify::hover', () => this._updateTrackStyle());
        this._hitArea.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            this._startDrag(event);
            return Clutter.EVENT_STOP;
        });
        this._hitArea.connect('button-release-event', () => Clutter.EVENT_STOP);

        this._percentLabel = new St.Label({
            style_class: 'di-vol-percent',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.END,
            text: '0%',
        });

        this.add_child(this._muteBtn);
        this.add_child(this._hitArea);
        this.add_child(this._percentLabel);
        this._initMixer();
    }

    get dragging() {
        return this._dragging;
    }

    _onDestroy() {
        this._destroyed = true;
        if (this._fillIdleId) {
            GLib.source_remove(this._fillIdleId);
            this._fillIdleId = 0;
        }
        this._endDrag();
        this._mixerStream?.disconnectObject(this);
        this._mixerStream = null;
        this._mixerControl?.disconnectObject(this);
        this._mixerControl = null;
    }

    _initMixer() {
        try {
            this._mixerControl = Volume.getMixerControl();
            this._mixerControl.connectObject(
                'state-changed', () => this._bindDefaultSink(),
                'default-sink-changed', () => this._bindDefaultSink(),
                this);
            this._bindDefaultSink();
        } catch (e) {
            console.warn(`dynamic-island: volume control unavailable: ${e.message}`);
        }
    }

    _bindDefaultSink() {
        if (this._destroyed)
            return;
        this._mixerStream?.disconnectObject(this);
        this._mixerStream = this._mixerControl?.get_default_sink() ?? null;
        if (this._mixerStream) {
            this._mixerStream.connectObject(
                'notify::volume', () => this._syncFromStream(),
                'notify::is-muted', () => this._syncFromStream(),
                this);
        }
        this._syncFromStream();
    }

    _syncFromStream() {
        if (this._destroyed || this._dragging)
            return;
        const max = this._mixerControl?.get_vol_max_norm() || 65536;
        const muted = !this._mixerStream || this._mixerStream.is_muted;
        const rawLevel = this._mixerStream ? Math.max(0, Math.min(1, this._mixerStream.volume / max)) : 0;
        if (rawLevel > 0.005)
            this._lastNonZero = rawLevel;
        this._level = muted ? 0 : rawLevel;
        this._muted = muted || this._level === 0;
        this._updateDisplay(true);
    }

    _updateDisplay(animate) {
        if (this._destroyed)
            return;
        const pct = this._muted ? 0 : Math.round(this._level * 100);
        this._percentLabel.text = `${pct}%`;
        this._muteBtn.accessible_name = pct === 0 ? 'Unmute' : 'Mute';
        const nextIcon = pct === 0 ? 'volume-x' : pct <= 35 ? 'volume-1' : 'volume-2';
        if (nextIcon !== this._iconName) {
            this._iconName = nextIcon;
            if (animate && this.visible && this._icon.mapped) {
                this._icon.remove_all_transitions();
                this._icon.ease({
                    opacity: 75,
                    duration: 75,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onComplete: () => {
                        if (this._destroyed || this._iconName !== nextIcon)
                            return;
                        this._icon.gicon = icon(nextIcon);
                        this._icon.ease({opacity: 255, duration: 105, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
                    },
                });
            } else {
                this._icon.remove_all_transitions();
                this._icon.gicon = icon(nextIcon);
                this._icon.opacity = 255;
            }
        }
        this._applyFill(animate);
    }

    _scheduleFillSync() {
        if (this._destroyed || this._fillIdleId)
            return;
        this._fillIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._fillIdleId = 0;
            this._applyFill(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    _applyFill(animate) {
        if (this._destroyed || !this._track.mapped)
            return;
        const trackWidth = this._track.width;
        if (trackWidth <= 0)
            return;
        const targetWidth = Math.round(trackWidth * Math.max(0, Math.min(1, this._level)));
        if (animate && this.visible && !this._dragging) {
            this._fill.ease({width: targetWidth, duration: 170, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } else {
            this._fill.remove_all_transitions();
            this._fill.width = targetWidth;
        }
    }

    _updateTrackStyle() {
        if (this._destroyed)
            return;
        const active = this._hitArea.hover || this._dragging;
        if (active) {
            this._track.add_style_class_name('di-vol-track-active');
            this._percentLabel.add_style_class_name('di-vol-percent-active');
        } else {
            this._track.remove_style_class_name('di-vol-track-active');
            this._percentLabel.remove_style_class_name('di-vol-percent-active');
        }
        this._track.ease({height: active ? 7 : 6, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _onScroll(event) {
        if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
            return Clutter.EVENT_STOP;
        const dir = event.get_scroll_direction();
        let delta = 0;
        if (dir === Clutter.ScrollDirection.UP) {
            delta = 0.04;
        } else if (dir === Clutter.ScrollDirection.DOWN) {
            delta = -0.04;
        } else if (dir === Clutter.ScrollDirection.SMOOTH) {
            const [, dy] = event.get_scroll_delta();
            if (!dy)
                return Clutter.EVENT_STOP;
            const sign = (event.get_scroll_flags() & Clutter.ScrollFlags.INVERTED) ? 1 : -1;
            delta = Math.max(-0.05, Math.min(0.05, sign * dy * 0.04));
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        if (Math.abs(delta) >= 0.001)
            this._setVolume(this._level + delta, true);
        return Clutter.EVENT_STOP;
    }

    _setVolume(level, animate = false) {
        if (this._destroyed)
            return;
        const clamped = Math.max(0, Math.min(1, level));
        if (clamped > 0.005)
            this._lastNonZero = clamped;
        this._level = clamped;
        this._muted = clamped === 0;
        this._updateDisplay(animate && !this._dragging);
        if (!this._mixerStream || !this._mixerControl)
            return;
        const max = this._mixerControl.get_vol_max_norm() || 65536;
        const volume = Math.round(clamped * max);
        if (volume < 1) {
            this._mixerStream.volume = 0;
            if (!this._mixerStream.is_muted)
                this._mixerStream.change_is_muted(true);
        } else {
            this._mixerStream.volume = volume;
            if (this._mixerStream.is_muted)
                this._mixerStream.change_is_muted(false);
        }
        this._mixerStream.push_volume();
    }

    _toggleMute() {
        if (!this._mixerStream && this._mixerControl)
            this._bindDefaultSink();
        if (!this._mixerStream || !this._mixerControl)
            return;
        const muted = this._mixerStream.is_muted || this._mixerStream.volume === 0;
        const max = this._mixerControl.get_vol_max_norm() || 65536;
        if (muted) {
            if (this._mixerStream.volume === 0) {
                const restore = Math.max(0.05, Math.min(1, this._lastNonZero || 0.35));
                this._mixerStream.volume = Math.round(restore * max);
                this._mixerStream.push_volume();
            }
            this._mixerStream.change_is_muted(false);
        } else {
            this._lastNonZero = Math.max(0.05, Math.min(1, this._mixerStream.volume / max));
            this._mixerStream.change_is_muted(true);
        }
    }

    _setVolumeFromEvent(event) {
        const [stageX] = event.get_coords();
        const [trackX] = this._track.get_transformed_position();
        const [transformedW] = this._track.get_transformed_size();
        const width = transformedW > 0 ? transformedW : this._track.width;
        if (width > 0)
            this._setVolume(Math.max(0, Math.min(1, (stageX - trackX) / width)));
    }

    _startDrag(event) {
        if (this._destroyed)
            return;
        this._endDrag();
        this._dragging = true;
        this._grabActor = new Clutter.Actor({width: 0, height: 0, reactive: true});
        Main.uiGroup.add_child(this._grabActor);
        this._grab = global.stage.grab(this._grabActor);
        this._eventId = this._grabActor.connect('event', (_actor, ev) => this._onDragEvent(ev));
        this._updateTrackStyle();
        this._onDragChanged?.(true);
        this._setVolumeFromEvent(event);
    }

    _onDragEvent(ev) {
        try {
            const type = ev.type();
            if (type === Clutter.EventType.ENTER || type === Clutter.EventType.LEAVE)
                return Clutter.EVENT_PROPAGATE;
            if (type === Clutter.EventType.MOTION || type === Clutter.EventType.TOUCH_UPDATE) {
                if (type === Clutter.EventType.MOTION && (ev.get_state() & Clutter.ModifierType.BUTTON1_MASK) === 0) {
                    this._endDrag();
                    return Clutter.EVENT_STOP;
                }
                this._setVolumeFromEvent(ev);
                return Clutter.EVENT_STOP;
            }
            if ((type === Clutter.EventType.BUTTON_RELEASE && ev.get_button() === Clutter.BUTTON_PRIMARY) ||
                type === Clutter.EventType.TOUCH_END || type === Clutter.EventType.TOUCH_CANCEL) {
                if (type === Clutter.EventType.BUTTON_RELEASE)
                    this._setVolumeFromEvent(ev);
                this._endDrag();
                return Clutter.EVENT_STOP;
            }
            if (type === Clutter.EventType.KEY_PRESS && ev.get_key_symbol() === Clutter.KEY_Escape) {
                this._endDrag();
                return Clutter.EVENT_STOP;
            }
        } catch (e) {
            this._endDrag();
            console.error(e);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _endDrag() {
        if (this._eventId && this._grabActor) {
            this._grabActor.disconnect(this._eventId);
            this._eventId = 0;
        }
        if (this._grab) {
            this._grab.dismiss();
            this._grab = null;
        }
        if (this._grabActor) {
            this._grabActor.destroy();
            this._grabActor = null;
        }
        if (!this._dragging)
            return;
        this._dragging = false;
        if (this._destroyed)
            return;
        this._updateTrackStyle();
        this._syncFromStream();
        this._onDragChanged?.(false);
    }
});

export const Island = GObject.registerClass(
class Island extends St.BoxLayout {
    _init(settings) {
        super._init({
            style_class: 'di-island',
            reactive: true,
            track_hover: true,
            visible: false,
            clip_to_allocation: true,
            pivot_point: new Graphene.Point({x: 0.5, y: 0.5}),
        });
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._settings = settings;
        this._player = null;
        this._playing = false;
        this._hasMusic = false;
        this._expanded = false;
        this._shown = false;
        this._trackKey = null;
        this._indicators = new Map();
        this._toastActive = false;
        this._toastId = 0;
        this._hoverId = 0;
        this._timeline = null;
        this._layouts = buildLayouts(settings);
        this._layout = this._layouts.compact;
        this._geometry = this._layout;
        this._slot = null;
        this._position = null;
        this._restWidth = 0;
        this._artBackground = '';
        this._artCancellable = new Gio.Cancellable();
        this._levels = new Array(EQ_LEVELS).fill(0);
        this._targets = new Array(EQ_LEVELS).fill(0);
        this._phase = 0;
        this._accent = accentGradient(settings.get_string('accent-color'));

        this._topRow = new St.BoxLayout({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this._topRow);

        this._art = new St.Bin({style_class: 'di-art', pivot_point: new Graphene.Point({x: 0.5, y: 0.5})});
        this._topRow.add_child(this._art);

        // Gap the clock shows through in notch mode
        this._notch = new St.Widget({visible: false, x_expand: true});
        this._notch.connect('notify::x', () => this._reposition());

        this._text = new St.BoxLayout({style_class: 'di-text', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        // Through the layout manager: St.BoxLayout has `vertical` up to GNOME 47 and `orientation` from 48
        this._text.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._source = new St.BoxLayout({style_class: 'di-source', visible: false});
        this._sourceIcon = new St.Icon({style_class: 'di-source-icon'});
        this._sourceLabel = new St.Label({style_class: 'di-source-label', y_align: Clutter.ActorAlign.CENTER});
        this._source.add_child(this._sourceIcon);
        this._source.add_child(this._sourceLabel);
        this._text.add_child(this._source);
        this._title = new St.Label({style_class: 'di-title'});
        this._artist = new St.Label({style_class: 'di-artist', visible: false});
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._artist.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._text.add_child(this._title);
        this._text.add_child(this._artist);
        // Expanded like NotchNook: track text with the controls under it
        this._media = new St.BoxLayout({style_class: 'di-media', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._media.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._media.add_child(this._text);
        this._topRow.add_child(this._media);
        this._topRow.add_child(this._notch);

        this._eq = new St.DrawingArea({height: EQ_HEIGHT, y_align: Clutter.ActorAlign.CENTER});
        this._eq.connect('repaint', area => this._drawEq(area));
        this._eq.width = this._eqWidth();
        this._topRow.add_child(this._eq);
        this._eqTimeline = new Clutter.Timeline({actor: this._eq, duration: 1000, repeat_count: -1});
        this._eqTimeline.connect('new-frame', () => this._stepEq(this._eqTimeline.get_delta() / 1000));

        this._controls = new St.BoxLayout({style_class: 'di-controls', visible: false, x_align: Clutter.ActorAlign.START});
        this._controls.add_child(this._button('previous', () => this._player?.previous()));
        this._playButton = this._button('pause', () => this._player?.playPause());
        this._playButton.add_style_class_name('di-play');
        this._controls.add_child(this._playButton);
        this._controls.add_child(this._button('next', () => this._player?.next()));
        this._media.add_child(this._controls);


        this._indicatorBox = new St.BoxLayout({style_class: 'di-indicators', visible: false, y_align: Clutter.ActorAlign.CENTER});
        this._topRow.add_child(this._indicatorBox);

        this._toastBox = new St.BoxLayout({style_class: 'di-toast', visible: false, y_align: Clutter.ActorAlign.CENTER});
        this._toastIcon = new St.Icon({style_class: 'di-toast-icon'});
        this._toastBar = new St.Widget({
            style_class: 'di-level',
            width: BAR_W,
            y_align: Clutter.ActorAlign.CENTER,
            layout_manager: new Clutter.BinLayout(),
        });
        this._toastFill = new St.Widget({style_class: 'di-level-fill', width: 0});
        this._toastBar.add_child(this._toastFill);
        this._toastLabel = new St.Label({style_class: 'di-toast-label', y_align: Clutter.ActorAlign.CENTER});
        this._toastLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._toastBox.add_child(this._toastIcon);
        this._toastBox.add_child(this._toastBar);
        this._toastBox.add_child(this._toastLabel);
        this._topRow.add_child(this._toastBox);

        this._volumeRow = this._createVolumeRow();
        this._volumeRow.visible = false;
        this.add_child(this._volumeRow);

        // In the top bar notch the expanded island is the nook: views with tabs
        this._nook = new Nook(this, key => this._morph(() => this._nook.show(key)), key => this._openNook(key));
        this.add_child(this._nook);
        this._syncStyle();

        this._place();
        this._applyGeometry(this._compact());

        // Only runs while a visualizer is on screen, a running timeline keeps the frame clock ticking
        const syncEq = () => {
            if (this._eq.mapped || this._nook.music.eq.mapped)
                this._eqTimeline.start();
            else
                this._eqTimeline.stop();
        };
        this._eq.connect('notify::mapped', syncEq);
        this._nook.music.eq.connect('notify::mapped', syncEq);

        this.connect('notify::hover', () => this._onHover());
        this.connect('notify::width', () => this._reposition());
        this.connect('notify::height', () => this._reposition());
        this.connect('destroy', () => this._onDestroy());
        Main.layoutManager.connectObject('monitors-changed', () => this._reposition(), this);
        global.display.connectObject('in-fullscreen-changed', () => this._refresh(), this);
        settings.connectObject(
            'changed::position', () => this._place(),
            'changed::eq-style', () => this._setEqStyle(),
            'changed::width', () => this._updateLayouts(),
            'changed::art-size', () => this._updateLayouts(),
            'changed::art-size-expanded', () => this._updateLayouts(),
            'changed::art-shape', () => this._updateLayouts(),
            'changed::art-border', () => this._applyGeometry(this._geometry),
            'changed::art-compact', () => this._refresh(),
            'changed::art-spin', () => this._syncSpin(),
            'changed::text-width', () => this._refresh(),
            'changed::notch-style', () => this._syncStyle(),
            'changed::notch-mode', () => {
                this._setExpanded(false);
                this._refresh();
            },
            'changed::accent-color', () => {
                this._accent = accentGradient(settings.get_string('accent-color'));
                this._eq.queue_repaint();
                this._applyGeometry(this._geometry);
            },
            'changed', () => this._reposition(), this);
        this._eqId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 260, () => this._tickEq());
    }

    _onDestroy() {
        GLib.source_remove(this._eqId);
        this._eqTimeline.stop();
        if (this._toastId)
            GLib.source_remove(this._toastId);
        if (this._hoverId)
            GLib.source_remove(this._hoverId);
        this._timeline?.stop();
        this._artCancellable.cancel();
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        this._settings.disconnectObject(this);
        Main.panel.statusArea.dateMenu?.container.disconnectObject(this);
        Main.panel.statusArea.dateMenu?.disconnectObject(this);
        Main.panel.statusArea.dateMenu?.menu.disconnectObject(this);
        this._restoreClock?.();
    }

    // The slot is our parent: destroying it from the destroy handler makes Clutter destroy us twice and abort the shell
    destroy() {
        const slot = this._slot;
        this._slot = null;
        super.destroy();
        slot?.destroy();
    }

    _syncStyle() {
        if (this._settings.get_string('notch-style') === 'glass')
            this.add_style_class_name('di-glass');
        else
            this.remove_style_class_name('di-glass');
    }

    // The nook opens in the notch even with nothing playing
    get _nookOpen() {
        return this._hasNook() && this._expanded && !this._toastActive;
    }

    // Full notch mode: tabs under the notch. Basic is the plain island around the clock, music only.
    _hasNook() {
        return this._isNotch() && this._settings.get_string('notch-mode') === 'full';
    }

    _nookHas(key) {
        return this._hasNook() && this._nook.has(key);
    }

    // Opens the nook on a view by itself (clock click, Claude chip, files for the tray);
    // false when there's no nook or that tab is off
    _openNook(key) {
        if (!this._nookHas(key))
            return false;
        if (this._expanded) {
            this._morph(() => this._nook.show(key));
        } else {
            this._nook.current = key;
            this._setExpanded(true);
        }
        return true;
    }

    _isNotch() {
        return !!this._slot && this._position === 'panel-notch' && !!Main.panel.statusArea.dateMenu;
    }

    _expandedGeometry() {
        const expanded = this._layouts.expanded;
        // In notch mode the clock sits in the top of the expanded island
        if (!this._isNotch())
            return expanded;
        const padding = [...expanded.padding];
        padding[0] += Main.panel.height;
        // Hangs from the top edge like the macOS notch: square top, round bottom
        return {...expanded, padding, topRadius: 0};
    }

    // In the top bar the island goes away with the panel, so toasts wouldn't be seen
    get hiddenByFullscreen() {
        return !!this._slot && !!Main.layoutManager.primaryMonitor?.inFullscreen;
    }

    _compact() {
        return this._slot ? this._layouts.panelCompact : this._layouts.compact;
    }

    _updateLayouts() {
        this._layouts = buildLayouts(this._settings);
        this._refresh();
    }

    // Vinyl mode: the cover turns while playing and stops where it is when paused
    _syncSpin() {
        const enabled = this._settings.get_boolean('art-spin');
        const spin = enabled && this._playing;
        if (spin === !!this._art.get_transition('di-spin'))
            return;
        if (spin) {
            // Plain transition, not ease(): ease() keeps the shell in "busy" mode for as long as it runs
            const angle = this._art.rotation_angle_z % 360;
            const transition = new Clutter.PropertyTransition({
                property_name: 'rotation-angle-z',
                duration: 8000,
                repeat_count: -1,
                progress_mode: Clutter.AnimationMode.LINEAR,
            });
            transition.set_from(angle);
            transition.set_to(angle + 360);
            this._art.add_transition('di-spin', transition);
        } else {
            this._art.remove_transition('di-spin');
            if (!enabled)
                this._art.rotation_angle_z = 0;
        }
    }

    // Puts the island in a top bar slot, or floating as top chrome for the screen positions
    _place() {
        const position = this._settings.get_string('position');
        if (position === this._position)
            return;
        this._position = position;
        // A morph still running would animate a detached actor while we move between parents
        this._timeline?.stop();
        this._timeline = null;
        Main.panel.statusArea.dateMenu?.container.disconnectObject(this);
        Main.panel.statusArea.dateMenu?.disconnectObject(this);
        Main.panel.statusArea.dateMenu?.menu.disconnectObject(this);
        this._restoreClock?.();
        if (this._slot) {
            this._slot.remove_child(this);
            this._slot.destroy();
            this._slot = null;
        } else if (this.get_parent()) {
            Main.layoutManager.removeChrome(this);
        }

        const target = PANEL_SLOTS[position];
        if (target) {
            // Empty slot reserves room for the resting island; the expanded island overlaps its neighbours
            this._slot = new St.Widget({width: 0});
            this._slot.connect('notify::width', () => this._reposition());
            Main.panel[target[0]].insert_child_at_index(this._slot, target[1]);
            this._slot.add_child(this);
            if (this._isNotch()) {
                const clock = Main.panel.statusArea.dateMenu.container;
                const sync = () => {
                    this._notch.width = clock.width;
                    this._reposition();
                };
                clock.connectObject('notify::width', sync, 'notify::x', sync, this);
                const dateMenu = Main.panel.statusArea.dateMenu;
                dateMenu.connectObject('notify::hover', () => this._onHover(), this);
                dateMenu.menu.connectObject('open-state-changed', () => this._onHover(), this);
                // A click on the clock (or Super+V) opens our notifications instead of the shell's menu,
                // unless that tab is off
                const menu = dateMenu.menu;
                const open = menu.open;
                menu.open = (...args) => this._openNook('alerts') || open.apply(menu, args);
                this._restoreClock = () => {
                    delete menu.open;
                    this._restoreClock = null;
                };
                sync();
            }
        } else {
            Main.layoutManager.addTopChrome(this);
        }
        // Reparenting cuts the show animation short, which would leave a shown island invisible
        if (this._shown) {
            this.remove_all_transitions();
            this.set({opacity: 255, scale_x: 1, scale_y: 1});
        } else {
            // Same for the hide animation: without its onComplete the island would stay around, empty and clickable
            this.remove_all_transitions();
            this.hide();
        }
        this._refresh();
    }

    _fitSlot() {
        // The notch island sits behind the clock, so it takes no room in the top bar
        if (this._slot && !this._layout.expanded && !this._isNotch())
            this._slot.ease({width: this._shown ? this._restWidth : 0, duration: 300, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    vfunc_button_release_event(event) {
        if (this._volDragging)
            return Clutter.EVENT_STOP;
        if (event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        // In the notch clicks open the nook; inside it only its buttons react
        if (this._isNotch()) {
            this._setExpanded(true);
            return Clutter.EVENT_STOP;
        }
        // First click opens the details, the next one opens the player
        if (!this._expanded && this._hasMusic && this._settings.get_string('expand-on') !== 'hover') {
            this._setExpanded(true);
            return Clutter.EVENT_STOP;
        }
        this._player?.raise();
        return Clutter.EVENT_STOP;
    }

    _button(name, callback) {
        const button = new St.Button({style_class: 'di-btn', child: new St.Icon({gicon: icon(name)})});
        button.connect('clicked', callback);
        return button;
    }

    _createVolumeRow() {
        return new VolumeRow(dragging => this._onVolDragChanged(dragging));
    }

    get _volDragging() {
        return this._volumeRow.dragging || !!this._nook?.music.volume.dragging;
    }

    _onVolDragChanged(dragging) {
        if (dragging) {
            if (this._hoverId) {
                GLib.source_remove(this._hoverId);
                this._hoverId = 0;
            }
            return;
        }
        if (this._expanded && !this._nook.busy && !this._isPointerInside())
            this._setExpanded(false);
    }

    _isPointerInside() {
        if (!this.mapped || !this.visible)
            return false;
        const [px, py] = global.get_pointer();
        const [ax, ay] = this.get_transformed_position();
        const [aw, ah] = this.get_transformed_size();
        if (aw > 0 && ah > 0 && px >= ax && px <= ax + aw && py >= ay && py <= ay + ah)
            return true;
        if (this._isNotch()) {
            const dateMenu = Main.panel.statusArea.dateMenu;
            if (dateMenu?.mapped && !dateMenu.menu.isOpen) {
                const [dx, dy] = dateMenu.get_transformed_position();
                const [dw, dh] = dateMenu.get_transformed_size();
                if (dw > 0 && dh > 0 && px >= dx && px <= dx + dw && py >= dy && py <= dy + dh)
                    return true;
            }
        }
        return false;
    }

    // source is the app playing: {name, icon}
    setPlayer(player, source) {
        this._player = player;
        this._hasMusic = !!player && !!player.trackTitle && player.status !== 'Stopped';
        // Kept here: the timers below would throw reading a player the shell just closed, which stops them
        this._playing = this._hasMusic && player.status === 'Playing';
        if (this._hasMusic) {
            this._playButton.child.gicon = icon(player.status === 'Playing' ? 'pause' : 'play');
            this._nook.music.update(player, source, this._playButton.child.gicon);
            this._sourceIcon.gicon = toGicon(source.icon);
            this._sourceLabel.text = source.name;
            this._source.visible = this._expanded && !!source.name;
            const key = `${player.trackTitle}\n${player.trackArtists.join(', ')}\n${player.trackCoverUrl}`;
            if (key !== this._trackKey) {
                this._trackKey = key;
                this._swapTrack(player);
            }
        } else {
            this._nook.music.update(null);
        }
        this._refresh();
        this._syncSpin();
        this._tickEq();
    }

    // Temporary takeover of the island (volume, brightness, charger, Bluetooth)
    toast(icon, text, {level = null, color = null, duration = 2500} = {}) {
        this._toastIcon.gicon = toGicon(icon);
        this._toastIcon.style = color ? `color: ${color};` : null;
        this._toastLabel.text = text;
        this._toastLabel.visible = !!text;
        this._toastBar.visible = level !== null;
        if (level !== null) {
            this._toastFill.ease({
                width: Math.round(BAR_W * Math.max(0, Math.min(level, 1))),
                duration: 120,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }

        const wasActive = this._toastActive;
        this._toastActive = true;
        if (this._toastId)
            GLib.source_remove(this._toastId);
        this._toastId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, duration, () => {
            this._toastId = 0;
            this._toastActive = false;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
        this._refresh();
        if (!wasActive) {
            this._toastBox.opacity = 0;
            this._toastBox.ease({opacity: 255, duration: 250, delay: 100, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
    }

    // Small persistent indicator (screen recording, download progress); null removes it
    setIndicator(key, opts) {
        let chip = this._indicators.get(key);
        if (!opts) {
            if (chip) {
                chip.destroy();
                this._indicators.delete(key);
                this._refresh();
            }
            return;
        }
        const added = !chip;
        if (added) {
            chip = new St.Button({style_class: 'di-chip', can_focus: false, reactive: !!opts.onClick});
            chip.set_child(new St.BoxLayout({style_class: 'di-chip-box'}));
            chip.child.add_child(new St.Icon({style_class: 'di-chip-icon'}));
            chip.child.add_child(new St.Label({style_class: 'di-chip-label', y_align: Clutter.ActorAlign.CENTER}));
            const ring = new St.DrawingArea({style_class: 'di-chip-ring', y_align: Clutter.ActorAlign.CENTER, visible: false});
            ring.connect('repaint', () => drawRing(ring, chip._progress ?? 0, chip._color));
            chip.child.insert_child_at_index(ring, 0);
            if (opts.onClick)
                chip.connect('clicked', opts.onClick);
            this._indicatorBox.add_child(chip);
            this._indicators.set(key, chip);
        }
        const [ring, icon, label] = chip.child.get_children();
        // A progress ring (0..1) takes the icon's place
        const hasRing = opts.progress !== undefined;
        ring.visible = hasRing;
        icon.visible = !hasRing;
        if (hasRing) {
            chip._progress = opts.progress;
            chip._color = opts.color;
            ring.queue_repaint();
        } else {
            icon.gicon = toGicon(opts.icon);
        }
        icon.style = opts.color ? `color: ${opts.color};` : null;
        label.text = opts.text ?? '';
        label.visible = !!opts.text;
        if (added)
            this._refresh();
    }

    // Shows/hides each part for the current state, springing the island to its new size
    _refresh() {
        const hasIndicators = this._indicators.size > 0;
        this._morph(() => {
            const nook = this._nookOpen;
            const music = this._hasMusic && !this._toastActive && !nook;
            const expanded = music && this._expanded;
            const notch = this._isNotch() && !expanded && !nook;
            this._topRow.visible = !nook;
            this._art.visible = music && (expanded || this._settings.get_boolean('art-compact'));
            this._text.visible = music && !notch;
            this._media.visible = music && !notch;
            this._nook.visible = nook;
            this._notch.visible = notch;
            this._artist.visible = expanded;
            this._source.visible = expanded && !!this._sourceLabel.text;
            this._controls.visible = expanded;
            this._volumeRow.visible = expanded;
            this._eq.visible = music && !expanded;
            this._indicatorBox.visible = !this._toastActive && !nook && hasIndicators;
            this._toastBox.visible = this._toastActive;
        });
        // Floating island steps aside for fullscreen video (in the top bar it hides with the panel); toasts still
        // show because they replace the shell's OSD. Not trackFullscreen: it would force a hidden island visible.
        const fullscreen = !this._slot && Main.layoutManager.primaryMonitor?.inFullscreen;
        // The notch stays as a black pill around the clock, ready to open
        this._setShown(this._toastActive || (!fullscreen && (this._hasMusic || hasIndicators || this._hasNook())));
        this._fitSlot();
    }

    _setShown(shown) {
        if (shown === this._shown)
            return;
        this._shown = shown;
        if (shown) {
            this.show();
            this.set({opacity: 0, scale_x: 0.5, scale_y: 0.5});
            this.ease({opacity: 255, scale_x: 1, scale_y: 1, duration: 500, mode: Clutter.AnimationMode.EASE_OUT_BACK});
        } else {
            this.ease({
                opacity: 0,
                scale_x: 0.5,
                scale_y: 0.5,
                duration: 220,
                mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onComplete: () => this.hide(),
            });
        }
    }

    _onHover() {
        // Small hover intent delay so passing the mouse over the island doesn't make it jump
        if (this._hoverId)
            GLib.source_remove(this._hoverId);
        this._hoverId = 0;
        const dateMenu = Main.panel.statusArea.dateMenu;
        // Open calendar collapses the island so it doesn't sit under the menu
        const hover = this._isNotch()
            ? (this.hover || dateMenu.hover) && !dateMenu.menu.isOpen
            : this.hover;
        if (!hover && (this._nook.busy || this._volDragging))
            return;
        // In click mode hovering only closes the details (when the pointer leaves); the notch opens on hover like a real one
        if (hover && this._settings.get_string('expand-on') === 'click' && !this._hasNook())
            return;
        this._hoverId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, hover ? 90 : 220, () => {
            this._hoverId = 0;
            if (this._volDragging)
                return GLib.SOURCE_REMOVE;
            this._setExpanded(hover);
            return GLib.SOURCE_REMOVE;
        });
    }

    _setExpanded(expanded) {
        if (expanded === this._expanded)
            return;
        this._expanded = expanded;
        if (expanded && this._hasNook())
            this._nook.open(this._hasMusic);
        else if (!expanded)
            this._nook.closed();
        this._refresh();
        if (this._toastActive || (!this._hasMusic && !this._hasNook()))
            return;
        // Newly revealed content fades in once the island has started growing
        const nook = this._hasNook() ? [this._nook] : [this._source, this._artist, this._controls, this._volumeRow];
        for (const actor of expanded ? nook : [this._eq]) {
            actor.opacity = 0;
            actor.ease({opacity: 255, duration: 250, delay: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
    }

    // Applies a layout change, then springs size, corners, padding and cover to the new state.
    // Animated per frame and rounded to whole pixels so text and icons stay sharp while moving.
    _morph(change) {
        const [fromWidth, fromHeight] = this.get_size();
        const from = this._geometry;
        const fromLayout = this._layout;
        this._timeline?.stop();
        this._timeline = null;

        this.set_size(-1, -1);
        change();
        this._layout = (this._nookOpen || (this._expanded && this._hasMusic && !this._toastActive)) ? this._expandedGeometry() : this._compact();
        const to = this._layout;
        this._applyGeometry(to);
        const [, toWidth] = this.get_preferred_width(-1);
        if (!to.expanded)
            this._restWidth = toWidth;
        if (!this._shown || !fromWidth)
            return;

        const [, toHeight] = this.get_preferred_height(toWidth);
        if (toWidth === fromWidth && toHeight === fromHeight && to === fromLayout)
            return;
        this._applyGeometry(from, fromWidth, fromHeight);

        const timeline = new Clutter.Timeline({actor: this, duration: 650});
        timeline.connect('new-frame', () => {
            const p = spring(timeline.get_elapsed_time() / 1000);
            this._applyGeometry({
                radius: lerp(from.radius, to.radius, p),
                topRadius: lerp(from.topRadius ?? from.radius, to.topRadius ?? to.radius, p),
                padding: from.padding.map((v, i) => lerp(v, to.padding[i], p)),
                spacing: lerp(from.spacing, to.spacing, p),
                artSize: lerp(from.artSize, to.artSize, p),
                artRadius: lerp(from.artRadius, to.artRadius, p),
            }, lerp(fromWidth, toWidth, p), lerp(fromHeight, toHeight, p));
        });
        timeline.connect('stopped', (t, finished) => {
            if (!finished)
                return;
            this._applyGeometry(to);
            this.set_size(-1, -1);
            this._timeline = null;
        });
        this._timeline = timeline;
        timeline.start();
    }

    _applyGeometry(geometry, width, height) {
        this._geometry = geometry;
        const px = v => `${Math.max(0, Math.round(v))}px`;
        const top = px(geometry.topRadius ?? geometry.radius);
        const bottom = px(geometry.radius);
        // Width 0 = size to content, below 0 is handled by the layouts; music layouts only, toasts keep their own size
        const minWidth = this._hasMusic && !this._toastActive ? this._settings.get_int('width') : 0;
        this._text.style = `max-width: ${this._settings.get_int('text-width')}px;`;
        this._topRow.style = `spacing: ${px(geometry.spacing)};`;
        this.style = `border-radius: ${top} ${top} ${bottom} ${bottom}; padding: ${geometry.padding.map(px).join(' ')};` +
            ` spacing: ${this._volumeRow.visible ? '10px' : '0px'};` + (minWidth > 0 ? ` min-width: ${minWidth}px;` : '');
        const artSize = Math.round(geometry.artSize);
        this._art.set_size(artSize, artSize);
        const border = ART_BORDER[this._settings.get_string('art-border')]?.(this._settings);
        this._art.style = `${this._artBackground} border-radius: ${px(geometry.artRadius)};` + (border ? ` border: ${border};` : '');
        if (width !== undefined)
            this.set_size(Math.round(width), Math.round(height));
    }

    _swapTrack(player) {
        const apply = () => this._morph(() => {
            this._title.text = player.trackTitle;
            this._artist.text = player.trackArtists.join(', ');
            this._setArt(player.trackCoverUrl);
        });
        if (!this._shown || !this._text.visible) {
            apply();
            return;
        }

        // Old track slides up and fades, new one slides in from below
        this._text.ease({
            opacity: 0,
            translation_y: -8,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                apply();
                this._text.translation_y = 8;
                this._text.ease({opacity: 255, translation_y: 0, duration: 380, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            },
        });
        this._art.ease({
            scale_x: 0.6,
            scale_y: 0.6,
            opacity: 0,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => this._art.ease({
                scale_x: 1,
                scale_y: 1,
                opacity: 255,
                duration: 500,
                mode: Clutter.AnimationMode.EASE_OUT_BACK,
            }),
        });
    }

    _setArt(url) {
        // Whatever is still running for the previous track must not overwrite this one's cover
        this._artCancellable.cancel();
        const cancellable = this._artCancellable = new Gio.Cancellable();
        if (url.startsWith('file://')) {
            this._setArtFile(Gio.File.new_for_uri(url), cancellable);
            return;
        }
        if (!url.startsWith('http')) {
            this._setArtBackground(null);
            return;
        }
        // St can't load remote images, so https covers (Spotify) are downloaded to a cache first
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dynamic-island']);
        GLib.mkdir_with_parents(dir, 0o755);
        const dest = Gio.File.new_for_path(`${dir}/${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, url, -1)}`);
        if (dest.query_exists(null)) {
            this._setArtFile(dest, cancellable);
            return;
        }
        // Through a temp name so an interrupted download never passes for a cached cover
        const part = Gio.File.new_for_path(`${dest.get_path()}.part`);
        // shortcut: size is only checked after the download, cancel from a progress callback if huge covers show up
        Gio.File.new_for_uri(url).copy_async(part, Gio.FileCopyFlags.OVERWRITE, GLib.PRIORITY_DEFAULT,
            cancellable, null, (file, res) => {
                try {
                    file.copy_finish(res);
                    part.move(dest, Gio.FileCopyFlags.OVERWRITE, null, null);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`dynamic-island: cover download failed: ${e.message}`);
                    return;
                }
                if (!cancellable.is_cancelled())
                    this._setArtFile(dest, cancellable);
            });
    }

    // St loads background images synchronously in the compositor and the path comes from another app:
    // /dev/zero, a FIFO or a huge file would freeze the whole session, so only small regular files get through.
    // get_uri() also percent-encodes the quotes that could break out of the url("...") in the style.
    _setArtFile(file, cancellable) {
        file.query_info_async('standard::type,standard::size', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT,
            cancellable, (f, res) => {
                let uri = null;
                try {
                    const info = f.query_info_finish(res);
                    if (info.get_file_type() === Gio.FileType.REGULAR && info.get_size() <= ART_MAX_BYTES)
                        uri = f.get_uri();
                } catch (e) {
                    if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        return;
                }
                if (!cancellable.is_cancelled())
                    this._setArtBackground(uri);
            });
    }

    _setArtBackground(uri) {
        this._artBackground = uri ? `background-image: url("${uri}");` : '';
        this._nook.music.setArt(this._artBackground);
        this._applyGeometry(this._geometry);
    }

    _eqWidth() {
        return EQ_WIDTH[this._settings.get_string('eq-style')] ?? EQ_WIDTH.bars;
    }

    _setEqStyle() {
        this._eq.width = this._eqWidth();
        this._nook.music.eq.width = this._eqWidth();
        this._refresh();
    }

    _tickEq() {
        this._targets = this._targets.map(() => this._playing ? 0.15 + Math.random() * 0.85 : 0);
        return GLib.SOURCE_CONTINUE;
    }

    // Eases levels toward their targets each frame; skips repaints once a paused visualizer has settled
    _stepEq(dt) {
        const areas = [this._eq, this._nook.music.eq].filter(area => area.mapped);
        if (!areas.length)
            return;
        const playing = this._playing;
        const ease = 1 - Math.exp(-dt * 10);
        let moving = playing;
        this._levels = this._levels.map((level, i) => {
            const next = level + (this._targets[i] - level) * ease;
            moving ||= Math.abs(next - level) > 0.001;
            return next;
        });
        if (playing)
            this._phase += dt * 5;
        if (moving)
            areas.forEach(area => area.queue_repaint());
    }

    // Level at x (0..1) between the sample points, cosine-smoothed
    _levelAt(x) {
        const t = x * (EQ_LEVELS - 1), i = Math.min(Math.floor(t), EQ_LEVELS - 2);
        const f = (1 - Math.cos((t - i) * Math.PI)) / 2;
        return lerp(this._levels[i], this._levels[i + 1], f);
    }

    _drawEq(area) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const [top, bottom] = this._accent;
        const gradient = new Cairo.LinearGradient(0, 0, 0, h);
        gradient.addColorStopRGB(0, ...top);
        gradient.addColorStopRGB(1, ...bottom);
        cr.setSource(gradient);
        const levels = this._levels;
        const taper = x => Math.sin(Math.PI * x);

        switch (this._settings.get_string('eq-style')) {
        case 'spectrum':
            // Thin bars from the bottom, bass side a bit taller
            levels.forEach((level, i) => {
                const bh = 2 + level * (h - 2) * (1 - i * 0.06);
                roundedRect(cr, i * 4, h - bh, 2, bh);
            });
            cr.fill();
            break;
        case 'segments':
            // LED meter: 4 columns of up to 5 blocks
            for (let i = 0; i < 4; i++) {
                const lit = Math.max(1, Math.ceil(levels[i * 2] * 5));
                for (let j = 0; j < lit; j++)
                    roundedRect(cr, i * 6.33, h - j * 3.6 - 2.8, 4, 2.8);
            }
            cr.fill();
            break;
        case 'solid':
            cr.moveTo(0, h);
            for (let x = 0; x <= w; x++)
                cr.lineTo(x, h - 1 - this._levelAt(x / w) * (h - 1) * Math.sqrt(taper(x / w)));
            cr.lineTo(w, h);
            cr.fill();
            break;
        case 'wave': {
            const amp = levels.reduce((a, b) => a + b) / EQ_LEVELS * (h / 2 - 1.5);
            cr.setLineWidth(2);
            cr.setLineCap(Cairo.LineCap.ROUND);
            for (let x = 1; x < w; x++)
                cr.lineTo(x, h / 2 + amp * Math.sin(x / w * 3 * Math.PI + this._phase) * taper(x / w));
            cr.stroke();
            break;
        }
        case 'ribbon': {
            // Band mirrored around the middle, rippling as it plays
            const half = x => (0.75 + this._levelAt(x) * (h / 2 - 1)) * taper(x) *
                (0.75 + 0.25 * Math.sin(x * 2 * Math.PI + this._phase));
            for (let x = 0; x <= w; x++)
                cr.lineTo(x, h / 2 - half(x / w));
            for (let x = w; x >= 0; x--)
                cr.lineTo(x, h / 2 + half(x / w));
            cr.fill();
            break;
        }
        default:
            for (let i = 0; i < 4; i++) {
                const bh = 3 + levels[i * 2] * (h - 3);
                roundedRect(cr, i * 6, (h - bh) / 2, 3, bh);
            }
            cr.fill();
        }
        cr.$dispose();
    }

    _reposition() {
        if (this._isNotch()) {
            // Line the gap (or the whole expanded island) up with the clock
            const clock = Main.panel.statusArea.dateMenu.container;
            const anchor = this._notch.visible ? this._topRow.x + this._notch.x + this._notch.width / 2 : this.width / 2;
            this.set_position(Math.round(clock.x + clock.width / 2 - this._slot.x - anchor),
                Math.max(0, Math.round((Main.panel.height - this.height) / 2)));
            return;
        }
        if (this._slot) {
            const grow = PANEL_SLOTS[this._position][2];
            this.set_position(Math.round((this._slot.width - this.width) * grow),
                Math.max(0, Math.round((Main.panel.height - this.height) / 2)));
            return;
        }
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const [vertical, horizontal] = this._settings.get_string('position').split('-');
        const margin = this._settings.get_int('margin');
        let x = monitor.x + Math.floor((monitor.width - this.width) / 2);
        if (horizontal === 'left')
            x = monitor.x + margin;
        else if (horizontal === 'right')
            x = monitor.x + monitor.width - this.width - margin;
        const y = vertical === 'top'
            ? monitor.y + Main.panel.height + margin
            : monitor.y + monitor.height - this.height - margin;
        this.set_position(x, y);
    }
});
