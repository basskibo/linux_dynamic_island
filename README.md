# Dynamic Island for GNOME

<img src="icon.png" width="96" alt="">

<img width="500" height="269" alt="image" src="https://github.com/user-attachments/assets/39bb63b9-f8fb-444c-bd9d-0f3f877631af" />
<img width="500" height="269" alt="image" src="https://github.com/user-attachments/assets/10144d60-060b-4ad1-964d-82738655068a" />
<img width="500" height="269" alt="image" src="https://github.com/user-attachments/assets/9b18daea-04c7-4418-a638-b9b4c3043667" />

<img width="500" height="269" alt="image" src="https://github.com/user-attachments/assets/8ea98f0d-ac8b-4940-aafc-eaeee3c50711" />


iOS-style live island that shows what's playing (Spotify, YouTube in browsers, any MPRIS player).
Hover to expand with controls, click to open the player. Position is configurable in the extension settings: floating at a screen edge, or inside the top bar
(after Activities, left/right of the clock, before the system menu, or wrapped around the clock like the
iPhone notch). The music visualizer shape (bars, spectrum, segments, solid, wave, ribbon) and color are configurable too.

Supports GNOME Shell 46–51, tested on each with `tests/shell/run.sh` (needs Docker).

## The notch

With the position set to *around the clock*, the island is a notch that is always there. Hover the clock and it
opens into tabs, switched from the pill at the bottom. In the settings each tab except Music can be turned off,
and the *Basic* mode keeps the notch a plain music island, as before 3.7:

- **Music**: cover, title, visualizer, shuffle / previous / play / next / open the player.
- **Calendar**: the coming week's events (from GNOME Calendar and Online Accounts) and the month.
- **Focus**: a Pomodoro timer and a to-do list. Drag or scroll the minute ruler to set the length; while it runs
  the notch shows a progress ring and the countdown.
- **Notifications**: the shell's notifications. Clicking the clock opens this tab instead of GNOME's
  calendar menu (the Calendar tab has the month and events).
- **Tray** (off by default): files kept for later. Drag a file from any app onto the notch, or in Files right-click ›
  Scripts › *Send to notch*. To get the script: `ln -s ~/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/nautilus/"Send to notch" ~/.local/share/nautilus/scripts/`
- **Claude**: approve or deny Claude Code permission requests. A waiting request puts a bot icon with the count
  next to the notch; hover or click it to answer. Add to `~/.claude/settings.json`
  (Notification and Stop are optional, they show when Claude waits or is done):

```json
"hooks": {
  "PermissionRequest": [{"hooks": [{"type": "command", "timeout": 600,
    "command": "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/claude/notch-hook.js"}]}],
  "Notification": [{"hooks": [{"type": "command", "timeout": 10,
    "command": "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/claude/notch-hook.js"}]}],
  "Stop": [{"hooks": [{"type": "command", "timeout": 10,
    "command": "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/claude/notch-hook.js"}]}]
}
```

When the notch isn't running or nobody answers, the hook stays silent and Claude Code asks in the terminal.


### Kimi Code

Shows four short statuses from [Kimi Code](https://www.kimi.com/code/) in the island (works in any position):
*Working* (stays while the turn runs), *Approve* (a permission request is waiting), *Reply* (Kimi asks a
question with `AskUserQuestion`) and *Done* (turn finished). Click a chip or popup to focus the Kimi Code
window and answer there. *Approve* and *Reply* disappear after 30 seconds if unanswered, and never replace
another popup such as volume or battery. Approving or denying itself stays in Kimi Code: Kimi's hooks do
not let an external hook force-allow a command, so nothing is auto-approved from the island.

Turn the status chip or all notifications off in the settings. Add the hooks to `~/.kimi-code/config.toml`
(the TOML command expands `$HOME` in the shell):

```toml
[[hooks]]
event = "TurnStarted"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "PreToolUse"
matcher = "AskUserQuestion"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "PostToolUse"
matcher = "AskUserQuestion"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "PostToolUseFailure"
matcher = "AskUserQuestion"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "TaskStarted"
matcher = "question"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "PermissionRequest"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "PermissionResult"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "Stop"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "Interrupt"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "StopFailure"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5

[[hooks]]
event = "SessionEnd"
command = "gjs -m $HOME/.local/share/gnome-shell/extensions/dynamic-island@bjagetic/kimi/notch-hook.js"
timeout = 5
```

The look (black or glass) is in the settings.

## Install on another computer

```bash
gnome-extensions install --force releases/dynamic-island-3.7.zip
```

Log out and back in (required on Wayland), then:

```bash
gnome-extensions enable dynamic-island@bjagetic
```

Settings: open the Extensions app → Dynamic Island → ⚙, or run `gnome-extensions prefs dynamic-island@bjagetic`.

## Build the zip after changes

```bash
./pack.sh
```

Every version's zip is kept in `releases/`, named after `version-name` in `metadata.json`.
