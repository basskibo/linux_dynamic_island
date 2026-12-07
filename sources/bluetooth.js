import Gio from 'gi://Gio';
import GnomeBluetooth from 'gi://GnomeBluetooth';

const BLUE = '#0a84ff';

// Shows Bluetooth devices connecting and disconnecting
export class BluetoothSource {
    constructor(island, settings, gettext = s => s) {
        this._island = island;
        this._settings = settings;
        this._gettext = gettext;
        this._client = new GnomeBluetooth.Client();
        this._store = this._client.get_devices();
        this._devices = [];
        this._store.connectObject('items-changed', () => this._bindDevices(), this);
        this._bindDevices();
    }

    destroy() {
        this._devices.forEach(device => device.disconnectObject(this));
        this._devices = null;
        this._store.disconnectObject(this);
        this._store = null;
        this._client = null;
        this._island = null;
        this._settings = null;
        this._gettext = null;
    }

    _bindDevices() {
        this._devices.forEach(device => device.disconnectObject(this));
        this._devices = [];
        for (let i = 0; i < this._store.get_n_items(); i++) {
            const device = this._store.get_item(i);
            device.connectObject('notify::connected', () => this._onConnectedChanged(device), this);
            this._devices.push(device);
        }
    }

    _onConnectedChanged(device) {
        if (!this._settings.get_boolean('show-bluetooth'))
            return;
        const _ = this._gettext;
        const hasBattery = device.connected && device.battery_percentage > 0;
        const text = device.connected
            ? hasBattery
                ? _('%s connected · %d%%', device.alias, Math.round(device.battery_percentage))
                : _('%s connected', device.alias)
            : _('%s disconnected', device.alias);
        // Device-specific icon (headphones, mouse...) when the theme has one
        const icon = Gio.ThemedIcon.new_from_names([`${device.icon}-symbolic`, 'bluetooth-active-symbolic']);
        this._island.toast(icon, text, {color: BLUE});
    }
}
