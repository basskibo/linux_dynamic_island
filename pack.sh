#!/bin/sh
# gnome-extensions pack only picks up extension.js/prefs.js by default, so list the other modules
cd "$(dirname "$0")" || exit 1
version=$(sed -n 's/.*"version-name": "\(.*\)".*/\1/p' metadata.json)
gnome-extensions pack --force --extra-source=island.js --extra-source=nook.js --extra-source=nook --extra-source=claude --extra-source=kimi --extra-source=nautilus --extra-source=sources --extra-source=icons -o releases . &&
    mv releases/dynamic-island@bjagetic.shell-extension.zip "releases/dynamic-island-$version.zip" &&
    echo "releases/dynamic-island-$version.zip"
