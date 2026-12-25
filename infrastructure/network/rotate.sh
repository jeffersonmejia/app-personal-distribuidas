#!/bin/sh
# Keep access logs bounded without another service or Docker API permissions.
traefik "$@" &
proxy_pid=$!
(
  while kill -0 "$proxy_pid" 2>/dev/null; do
    sleep 10
    log=/var/log/traefik/access.log
    if [ -f "$log" ] && [ "$(wc -c < "$log")" -ge 10485760 ]; then
      if [ -f "$log.1" ]; then mv -f "$log.1" "$log.2"; fi
      mv -f "$log" "$log.1"
      kill -USR1 "$proxy_pid"
    fi
  done
) &
watch_pid=$!
trap 'kill -TERM "$proxy_pid" "$watch_pid" 2>/dev/null; wait "$proxy_pid"; exit 0' TERM INT
wait "$proxy_pid"
status=$?
kill -TERM "$watch_pid" 2>/dev/null
exit "$status"
