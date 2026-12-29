// Kimi Code hook: forwards compact status events (Working, Approve, Reply, Done) to the Dynamic Island.
// Register in ~/.kimi-code/config.toml with event rules listed in README.md. Stdout stays empty so Kimi
// Code's own permission flow is never changed; when the extension isn't running the hook is a no-op.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {mapHookEvent} from './state.js';

const BUS_NAME = 'org.gnome.Shell.Extensions.DynamicIsland';
const PATH = '/org/gnome/Shell/Extensions/DynamicIsland';
const IFACE = `${BUS_NAME}.Kimi`;
const TIMEOUT_MS = 3000;

function readStdin() {
    const [, bytes] = Gio.File.new_for_path('/dev/stdin').load_contents(null);
    return new TextDecoder().decode(bytes);
}

// Only gnome-shell may receive the status, and never auto-start anything on the bus
function ownerIsShell() {
    const bus = Gio.DBus.session;
    const [owner] = bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetNameOwner',
        new GLib.Variant('(s)', [BUS_NAME]), new GLib.VariantType('(s)'), Gio.DBusCallFlags.NONE, 2000, null).deepUnpack();
    const [pid] = bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetConnectionUnixProcessID',
        new GLib.Variant('(s)', [owner]), new GLib.VariantType('(u)'), Gio.DBusCallFlags.NONE, 2000, null).deepUnpack();
    const [, comm] = GLib.file_get_contents(`/proc/${pid}/comm`);
    return new TextDecoder().decode(comm).trim() === 'gnome-shell';
}

let event = {};
try {
    event = JSON.parse(readStdin());
} catch {}

try {
    const action = mapHookEvent(event);
    if (action && ownerIsShell()) {
        Gio.DBus.session.call_sync(BUS_NAME, PATH, IFACE, 'Notify',
            new GLib.Variant('(s)', [JSON.stringify({state: action})]), null,
            Gio.DBusCallFlags.NO_AUTO_START, TIMEOUT_MS, null);
    }
} catch (e) {
    // Extension off: stay silent so Kimi Code is unaffected
    printerr(`dynamic-island kimi hook: ${e.message}`);
}
