import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

const ART = 56;
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

// Player: cover with the app icon in its corner, title and artist, a small visualizer;
// under it one row of controls across the width: shuffle, previous, play/pause, next, open the app
export const MusicView = GObject.registerClass(
class MusicView extends St.BoxLayout {
    _init(island) {
        super._init({style_class: 'di-music', x_expand: true});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._gettext = island._gettext ?? (s => s);
        const _ = this._gettext;
        this._player = null;

        const top = new St.BoxLayout({style_class: 'di-music-top'});
        const cover = new St.Widget({layout_manager: new Clutter.BinLayout(), width: ART, height: ART});
        this._art = new St.Bin({style_class: 'di-music-art', width: ART, height: ART});
        this._badge = new St.Icon({style_class: 'di-music-badge', x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.END});
        cover.add_child(this._art);
        cover.add_child(this._badge);
        top.add_child(cover);

        const text = new St.BoxLayout({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        text.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._title = new St.Label({style_class: 'di-music-title'});
        this._artist = new St.Label({style_class: 'di-music-artist'});
        for (const label of [this._title, this._artist]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            text.add_child(label);
        }
        top.add_child(text);

        this.eq = new St.DrawingArea({height: 18, width: island._eqWidth(), y_align: Clutter.ActorAlign.CENTER});
        this.eq.connect('repaint', area => island._drawEq(area));
        top.add_child(this.eq);
        this.add_child(top);

        this._controls = new St.BoxLayout({style_class: 'di-music-controls', x_expand: true});
        this._shuffle = new St.Button({style_class: 'di-btn di-music-side', accessible_name: _('Shuffle'),
            child: new St.Icon({icon_name: 'media-playlist-shuffle-symbolic'})});
        this._shuffle.connect('clicked', () => this._setShuffle(!this._shuffleOn));
        this._play = island._button('pause', () => this._player?.playPause(), _('Play'));
        this._play.add_style_class_name('di-music-play');
        this._appButton = new St.Button({style_class: 'di-btn di-music-side', accessible_name: _('Open the player'), child: new St.Icon()});
        this._appButton.connect('clicked', () => this._player?.raise());
        // Spacers between the buttons spread them over the whole width
        const buttons = [this._shuffle, island._button('previous', () => this._player?.previous(), _('Previous track')), this._play,
            island._button('next', () => this._player?.next(), _('Next track')), this._appButton];
        buttons.forEach((button, i) => {
            if (i)
                this._controls.add_child(new St.Widget({x_expand: true}));
            this._controls.add_child(button);
        });
        this.add_child(this._controls);
        this._shuffleOn = false;
        this._shuffleBus = null;
        this.connect('destroy', () => (this._destroyed = true));
    }

    // player null = nothing playing
    update(player, source, playIcon) {
        const _ = this._gettext;
        this._player = player;
        this._controls.visible = !!player;
        this.eq.visible = !!player;
        this._badge.visible = !!player;
        if (!player) {
            this._title.text = _('Nothing playing');
            this._artist.text = _('Start music in any player');
            this._art.style = null;
            return;
        }
        this._title.text = player.trackTitle;
        this._artist.text = player.trackArtists.join(', ');
        this._badge.gicon = typeof source.icon === 'string' ? new Gio.ThemedIcon({name: source.icon}) : source.icon;
        this._appButton.child.gicon = this._badge.gicon;
        this._play.child.gicon = playIcon;
        this._play.accessible_name = player.status === 'Playing' ? _('Pause') : _('Play');
        this._readShuffle(player._busName);
    }

    // The shell's MprisPlayer doesn't expose Shuffle, so it's read and set over D-Bus.
    // Players without it (most browsers) keep the button hidden.
    _readShuffle(busName) {
        this._shuffleBus = busName;
        Gio.DBus.session.call(busName, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE, 'Shuffle']), new GLib.VariantType('(v)'), Gio.DBusCallFlags.NONE, 1000, null,
            (conn, res) => {
                let value = null;
                try {
                    value = conn.call_finish(res).deepUnpack()[0].deepUnpack();
                } catch {}
                if (busName !== this._shuffleBus || this._destroyed)
                    return;
                this._shuffle.opacity = typeof value === 'boolean' ? 255 : 0;
                this._shuffle.reactive = typeof value === 'boolean';
                this._shuffleOn = value === true;
                if (this._shuffleOn)
                    this._shuffle.add_style_pseudo_class('checked');
                else
                    this._shuffle.remove_style_pseudo_class('checked');
            });
    }

    _setShuffle(on) {
        if (!this._shuffleBus)
            return;
        const busName = this._shuffleBus;
        Gio.DBus.session.call(busName, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', [PLAYER_IFACE, 'Shuffle', new GLib.Variant('b', on)]), null, Gio.DBusCallFlags.NONE, 1000, null,
            () => this._readShuffle(busName));
    }

    // Same background-image style the island cover uses, already checked there
    setArt(background) {
        this._art.style = background || null;
    }
});
