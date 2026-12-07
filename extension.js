import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Island} from './island.js';
import {BatterySource} from './sources/battery.js';
import {BluetoothSource} from './sources/bluetooth.js';
import {MediaSource} from './sources/media.js';
import {OsdSource} from './sources/osd.js';
import {ProgressSource} from './sources/progress.js';
import {RecordingSource} from './sources/recording.js';

const SOURCES = [MediaSource, OsdSource, BatterySource, RecordingSource, BluetoothSource, ProgressSource];

function format(str, ...args) {
    let i = 0;
    return str.replace(/%(?:(\d+)\$)?([sd%])/g, (_, pos, spec) =>
        spec === '%' ? '%' : String(args[pos ? pos - 1 : i++] ?? ''));
}

export default class DynamicIslandExtension extends Extension {
    enable() {
        const gettext = (str, ...args) => {
            const translated = this.gettext(str);
            return args.length ? format(translated, ...args) : translated;
        };
        this._settings = this.getSettings();
        this._island = new Island(this._settings, gettext);
        this._sources = [];
        try {
            SOURCES.forEach(Source => this._sources.push(new Source(this._island, this._settings, gettext)));
        } catch (e) {
            // The shell won't call disable() after a failed enable(), so the OSD patch and island would stay behind
            this.disable();
            throw e;
        }
    }

    disable() {
        this._sources.forEach(source => source.destroy());
        this._sources = null;
        this._island.destroy();
        this._island = null;
        this._settings = null;
    }
}
