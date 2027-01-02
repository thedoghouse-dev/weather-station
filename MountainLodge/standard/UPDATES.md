# Dashboard release channels

Special follows Preview. The existing main workflow publishes each dashboard revision as a numbered tag. Standard follows Stable. Only promote a tested release after explicitly deciding to approve it for Standard. Do not move tags or automatically promote new main commits.

## Promote a tested release

Fetch the numbered tag and verify its commit against the tested dashboard, the published tag and main history. For example, after approving version 1.0.84, run the following from the repository.

```sh
git fetch origin main tag v1.0.84
git merge-base --is-ancestor v1.0.84 origin/main &&
git push origin refs/tags/v1.0.84:refs/tags/v1.0.84-stable
git ls-remote origin refs/tags/v1.0.84 refs/tags/v1.0.84-stable
```

The two lightweight tags must identify the same commit. A missing approval keeps that version off Standard. Stable upgrades are cumulative, so review all changes since the last stable release. Publish a higher numbered fix for an installed release.

## Install and verify

Existing manual Standard hubs need the new launcher and Compose configuration once. Build the approved numbered tag with standard/package.mjs. Use the bundle's upgrade.sh against the current installation, preserving data and the separately installed Wi-Fi helper. Do not run install.sh on an existing station.

Standard checks at startup and every 15 minutes. Special checks every five minutes. About shows the channel, installed version, last check and any available update. Check for updates requests a fresh check. Review the changes, tap Install update, then Confirm install. No automatic installation. A disconnected hub keeps its installed version and must reconnect to verify an update.

The launcher backs up primary logs before switching and restores the previous dashboard on a failed startup check. The writable releases directory holds staged software and active.json. After touchscreen upgrades, use About or /api/weather to verify the running revision. The base REVISION file still describes the manual bundle. Verify indoor logging and storage health after switching. Wi-Fi setup, firmware, Compose and launcher updates remain separate.

## Troubleshoot an update

Starting with v1.0.87, temporary network and DNS errors, timeouts, and server failures get up to two additional attempts per request after one and two seconds. A check has a 40-second budget and a confirmed install has an 85-second request budget after pending checks. Rate limits, certificate errors, invalid releases and file verification failures stop automatic retries. The dashboard never repeats the installation POST automatically.

Use Retry check in About after a failed check. Retry install revalidates the already confirmed release. A changed release needs a new review. If a request was interrupted during restart, check the installed version before retrying.

The launcher-backed dashboard writes UTC events to releases/update-events.jsonl on the hub. At 64 KiB it rotates to update-events.jsonl.1, retaining one prior file. Check the event, operation, step, attempt, code and HTTP status for the failed request. A verified event means the download was staged. Check active.json and About for activation. A rollback event means the previous worker restarted after a failed startup. The log excludes raw exception messages, credentials, network names and readings. It survives reboots. A log write failure does not block installation.
