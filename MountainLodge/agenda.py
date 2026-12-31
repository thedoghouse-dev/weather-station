"""Read one private Google iCal feed for the local Weather Station touchscreen."""
import getpass
import http.client
import json
import os
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import re
import sys
import time
from zoneinfo import ZoneInfo

import icalendar
import recurring_ical_events

ZONE = ZoneInfo("America/Denver")
SECRET = Path.home() / "weather-calendar" / "feed"
ORIGIN = "http://127.0.0.1:8732"
HOST = "127.0.0.1:8733"


def local(value):
    if not isinstance(value, datetime):
        return datetime.combine(value, datetime.min.time(), ZONE)
    return value.astimezone(ZONE) if value.tzinfo else value.replace(tzinfo=ZONE)


def today(data, day):
    start = local(day)
    stop = start + timedelta(days=1)
    calendar = icalendar.Calendar.from_ical(data)
    events = []
    for event in recurring_ical_events.of(calendar).between(start, stop):
        if event.get("STATUS") == "CANCELLED":
            continue
        raw = event.decoded("DTSTART")
        begin, end = local(raw), local(event.end)
        if begin >= stop or (end <= start and begin < start):
            continue
        title = " ".join(str(event.get("SUMMARY", "")).split())[:300] or "Busy"
        events.append(dict(title=title, allDay=not isinstance(raw, datetime),
                           start=int(begin.timestamp()*1000),
                           end=int(max(end.timestamp(), begin.timestamp()+60)*1000)))
    events.sort(key=lambda e: (not e["allDay"], e["start"]))
    return dict(until=int(stop.timestamp()*1000), events=events)


def download(url):
    # Fixed HTTPS host, private feeds only, no redirects or URL logging.
    if not re.fullmatch(r"https://calendar\.google\.com/calendar/ical/[^/?#\s]+/private-[\w-]+/basic\.ics", url):
        raise ValueError()
    conn = http.client.HTTPSConnection("calendar.google.com", timeout=15)
    try:
        conn.request("GET", url.split(".com", 1)[1])
        response = conn.getresponse()
        limit = 16 * 1024 * 1024
        data = response.read(limit+1)
        if response.status != 200 or len(data) > limit or not data.startswith(b"BEGIN:VCALENDAR"):
            raise ValueError()
        return data
    finally:
        conn.close()


class Agenda(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if (self.headers.get("Host") != HOST or self.headers.get("Origin") != ORIGIN
                or self.path != "/today"):
            return self.send_error(403)
        now = datetime.now(ZONE)
        cache = self.server
        if cache.key != now.date() or time.monotonic() >= cache.refresh:
            cache.key = now.date()
            cache.body = b""
            try:
                if SECRET.exists():
                    data = download(SECRET.read_text().strip())
                    cache.body = json.dumps(today(data, datetime.now(ZONE).date())).encode()
            except Exception:
                # Exceptions may contain the private address or event text.
                print("Calendar refresh failed", file=sys.stderr)
            cache.refresh = time.monotonic() + (295 if cache.body else 30)
        self.send_response(200 if cache.body else 204)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(cache.body)))
        self.end_headers()
        self.wfile.write(cache.body)


if __name__ == "__main__":
    if sys.argv[1:] == ["connect"]:
        os.umask(0o077)
        url = (getpass.getpass("Secret iCal address: ") if sys.stdin.isatty()
               else sys.stdin.readline()).strip()
        try:
            today(download(url), datetime.now(ZONE).date())
        except Exception:
            sys.exit("Could not read the private Google Calendar feed. Check the address and connection.")
        temp = SECRET.with_suffix(".new")
        temp.write_text(url)
        temp.replace(SECRET)
        print("Calendar connected.")
    else:
        server = HTTPServer(("127.0.0.1", 8733), Agenda)
        server.key = None
        server.serve_forever()
