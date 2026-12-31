# Touchscreen calendar

Digital and Analog show the current or next timed appointment, then all-day events if no timed appointment remains. Tap to see all remaining events for today in Mountain Time. The card disappears after the last event, on an empty day or if the service is unavailable. Google may cache updates. The Hub checks every five minutes.

## Adding appointments

Choose **☰ → Add Appointment** or **＋ Add Appointment** in the agenda. Enter a title, select a writable Google Calendar, and choose a date. Timed events start and end on the same day in Mountain Time. All day covers one calendar date. The next hour is selected by default, or 9 AM tomorrow if a full hour would run into midnight. Check Google before retrying an unconfirmed save. Anyone at the touchscreen can create events, including on shared writable calendars.

Enable Google Calendar API and use the desktop setup below with `--calendar` instead of `--complete`. Approve the calendar list read and event management scopes. The service stores calendar.json privately beside tasks.json. Install the updated agenda.py and restart the user service. Tasks authorization is separate. To disable appointment entry, remove calendar.json and restart the service.

The existing iCal feed remains the main agenda. For other writable calendars the service requests only events tagged as created by Weather Hub. Saved appointments appear on their scheduled day until they end. The Hub has no event editing, deletion or guest controls.

## Adding tasks

With Tasks write access, choose **☰ → Add Task** even on an empty day, or tap **＋ Add Task** in the agenda. Use the on-screen keyboard, select a Google Tasks list and choose Today, Tomorrow or Choose date. Save sends one task to Google. Today's tasks appear immediately after confirmation. Future tasks appear on their scheduled day in Mountain Time. Check Google before retrying an unconfirmed save. Anyone at the touchscreen can add tasks.

## Completing tasks on the touchscreen

For optional completion, add `--complete` to the desktop connection command below. Google grants full Tasks access. The Hub only offers completion for listed tasks, using short-lived action tokens and the kiosk origin. Anyone using the touchscreen can complete tasks. Keep the Pi and its local accounts trusted.

Tap the square beside a task. Undo cancels during the ten-second countdown, even after closing the agenda. The browser submits completion when the countdown expires. Reloading during the countdown cancels it. The row disappears after Google confirms. If confirmation fails, check Google Tasks before retrying. Use the default read-only connection for display only.

## Optional Google Tasks

Enable Google Tasks API for a Google desktop OAuth client. In the Pi service directory run `venv/bin/pip install google-auth requests`. On a trusted desktop with Python and google-auth-oauthlib run `python connect_tasks.py CLIENT_JSON USER@HUB -i SSH_KEY` with a verified SSH host key. Approve read-only Tasks access in the browser. Restart the Pi user service with `systemctl --user restart weather-calendar`. Keep the private tasks.json file outside the repository and station backups. To disconnect remove that file, restart the service and revoke access in Google if appropriate. Reconnect if the grant expires.

The touchscreen lists incomplete tasks across lists using the earlier of the scheduled date and deadline. It ignores undated and future-only tasks. Dates follow the station day. Tap the card for titles and complete tasks in Google. Calendar and Tasks can work independently.

## Optional Pi service

The kiosk must use the loopback URL http://127.0.0.1:8732/. LAN and remote browsers do not request appointments. Anyone viewing the touchscreen can read titles. The separate service listens only on loopback and accepts the kiosk origin. Use a trusted single-user Pi. Local programs can access the service.

From MountainLodge on the Pi with Python 3.13 and venv installed, run as the kiosk user.

```sh
install -d -m 700 ~/weather-calendar
cp agenda.py test_agenda.py ~/weather-calendar/
install -D -m 644 weather-calendar.service ~/.config/systemd/user/weather-calendar.service
cd ~/weather-calendar
python3 -m venv venv
venv/bin/pip install recurring-ical-events==3.10.3
venv/bin/python -m unittest test_agenda
venv/bin/python agenda.py connect
systemctl --user daemon-reload
systemctl --user enable --now weather-calendar
```

At the hidden prompt paste the [Google Calendar secret address in iCal format](https://support.google.com/calendar/answer/37648). It grants read-only access to the whole calendar. The service stores it in a private file outside station backups and processes the feed in memory. Never share it. For a smaller scope use a dedicated calendar. To change calendars run the connect command again and restart the user service. To disconnect, disable the service with `systemctl --user disable --now weather-calendar`, delete only `~/weather-calendar/feed` and reload the kiosk. Reset the secret address in Google if exposed. Dashboard updates do not install or update this service.
