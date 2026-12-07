A capability that lets you indicate to team members that you "locked" a robot. This is very useful when the number of robots developers can test on is limited and coordination is required to avoid conflicting tests to run on the same robot.

## Features
- allows only the user who locked it to un-lock
- locking user may optionally add a note to add context, this will appear next to the lock status to your team-members
- reserve a robot for a future time from the fleet component; reservations are shared with the team, show in the user's local timezone, and can be edited or canceled by their owner
- repeat reservations weekly without an end date; editing or canceling an occurrence applies to the whole series
- automatically lock the robot for the reservation owner, using the reservation description as the lock note, for the reserved time
- (optionally) show lock status and name on shell prompt (see below for setup).

Reservations are stored with the capability's shared MQTT data and are intended for team coordination. The fleet component rejects overlaps found in the currently synchronized schedule.

## Setup Shell Prompt Indicator

In addition to showing the lock status in the UI component, which you can embed in your own dashboards wherever you want, it also lets you add the current lock status to the `PS1` (shell prompt) on the robot. To set this up just add the following to your `.bashrc` (or similar for other shells):
```shell
. ~/.transitive/packages/@transitive-robotics/robot-lock/robot-lock-prompt.sh
```
If you are running the capability in a Docker container and want the prompt on the host to be set as well, you can, just use the host-mounted path above instead, i.e., whatever path you used with docker's `-v $THE_PATH:/root/.transitive` (or analogously for Docker Compose).
