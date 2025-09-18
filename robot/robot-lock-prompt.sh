#!/bin/bash
# Robot lock status integration script

# Directory where this script lives
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROBOT_LOCK_FILE="$SCRIPT_DIR/.robot-lock"
ROBOT_LOCK_MESSAGE_FILE="$SCRIPT_DIR/.robot-lock-message"

if [ -f "$ROBOT_LOCK_MESSAGE_FILE" ]; then
  echo "This device is currently locked:"
  echo -n "  \""
  cat "$ROBOT_LOCK_MESSAGE_FILE" 2>/dev/null
  echo -n "\" ("
  cat "$ROBOT_LOCK_FILE" 2>/dev/null
  echo ")"
fi

# Status file is always next to this script
export ROBOT_LOCK_STATUS_FILE="$SCRIPT_DIR/.robot-lock-status"

# Function to get robot lock status
get_robot_lock_status() {
  if [ -f "$ROBOT_LOCK_STATUS_FILE" ]; then
    cat "$ROBOT_LOCK_STATUS_FILE" 2>/dev/null
  fi
}

# Add to PS1 if not already present
if [[ "$PS1" != *"get_robot_lock_status"* ]]; then
  PS1="\$(get_robot_lock_status)$PS1"
fi
