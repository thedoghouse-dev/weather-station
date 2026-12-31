"""Read calendar events and pending Google Tasks for the local touchscreen."""
from concurrent.futures import ThreadPoolExecutor
import getpass
import http.client
import json
import os
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import re
import secrets
import sys
import time
from zoneinfo import ZoneInfo
from urllib.parse import quote

import icalendar
import recurring_ical_events

ZONE = ZoneInfo("America/Denver")
SECRET = Path.home() / "weather-calendar" / "feed"
TASKS = SECRET.with_name("tasks.json")
ORIGIN = "http://127.0.0.1:8732"
HOST = "127.0.0.1:8733"
WRITE_SCOPE = "https://www.googleapis.com/auth/tasks"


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


def pending(session, day):
    def pages(path, fields, **params):
        params.update(maxResults=100, fields=f"nextPageToken,items({fields})")
        while True:
            response = session.get("https://tasks.googleapis.com/tasks/v1/" + path,
                                   params=params, timeout=10)
            response.raise_for_status()
            page = response.json()
            yield from page.get("items", [])
            if not page.get("nextPageToken"):
                return
            params["pageToken"] = page["nextPageToken"]

    tasks = []
    for group in pages("users/@me/lists", "id"):
        path = "lists/" + quote(group["id"], safe="") + "/tasks"
        for item in pages(path, "id,etag,title,status,due,deadline,deleted,hidden",
                          showCompleted="false", showAssigned="true"):
            if item.get("status") != "needsAction" or item.get("deleted") or item.get("hidden"):
                continue
            # Google supplies date-only values even when due contains a UTC timestamp.
            dates = []
            if item.get("due"):
                dates.append(date.fromisoformat(item["due"][:10]))
            limit = item.get("deadline", {}).get("date", {})
            if all(limit.get(k) for k in ("year", "month", "day")):
                dates.append(date(limit["year"], limit["month"], limit["day"]))
            if dates and min(dates) <= day:
                due = min(dates)
                title = " ".join(item.get("title", "").split())[:300] or "Untitled task"
                tasks.append(dict(title=title, due=due.isoformat(), overdue=due < day,
                                  target=(group["id"], item["id"], item.get("etag"))))
    return sorted(tasks, key=lambda task: task["due"])


def task_session(write=False):
    from google.oauth2.credentials import Credentials
    from google.auth.transport.requests import AuthorizedSession
    info = json.loads(TASKS.read_text())
    if write and info.get("scopes") != [WRITE_SCOPE]:
        raise PermissionError()
    scopes = info.get("scopes", [WRITE_SCOPE + ".readonly"])
    return AuthorizedSession(Credentials.from_authorized_user_info(info, scopes))


def read_tasks(day):
    with task_session() as session:
        return pending(session, day)


def expose_tasks(cache, tasks, writable):
    # Keep Google IDs on the Hub. Only current, visible tasks have action tokens.
    cache.targets = {}
    for task in tasks:
        target = task.pop("target")
        if writable:
            key = secrets.token_urlsafe(24)
            task["action"] = key
            cache.targets[key] = target
    return tasks


def complete_task(session, target):
    group, item, etag = target
    url = ("https://tasks.googleapis.com/tasks/v1/lists/" + quote(group, safe="") +
           "/tasks/" + quote(item, safe=""))
    response = session.patch(url, json={"status": "completed"}, timeout=12,
                             headers={"If-Match": etag} if etag else {})
    response.raise_for_status()
    if response.json().get("status") != "completed":
        raise ValueError()


class Agenda(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def allowed(self):
        return self.headers.get("Host") == HOST and self.headers.get("Origin") == ORIGIN

    def do_POST(self):
        if (not self.allowed() or self.path != "/complete" or
                self.headers.get("Content-Type") != "text/plain" or
                self.headers.get("Content-Length") != "32" or "Transfer-Encoding" in self.headers):
            return self.send_error(403)
        key = self.rfile.read(32).decode("ascii", errors="replace")
        cache = self.server
        target = cache.targets.get(key)
        if not target or cache.key != datetime.now(ZONE).date():
            return self.reply(409)
        try:
            with task_session(write=True) as session:
                complete_task(session, target)
        except Exception:
            cache.refresh = 0
            return self.reply(502)
        del cache.targets[key]
        result = json.loads(cache.body)
        result["tasks"] = [t for t in result["tasks"] if t.get("action") != key]
        cache.body = json.dumps(result).encode()
        self.reply(204)

    def do_GET(self):
        if not self.allowed() or self.path != "/today":
            return self.send_error(403)
        now = datetime.now(ZONE)
        cache = self.server
        if cache.key != now.date() or time.monotonic() >= cache.refresh:
            cache.key = now.date()
            cache.targets = {}
            cache.body = b""
            result = dict(events=[], until=int(local(now.date()+timedelta(days=1)).timestamp()*1000))
            ready = False
            if TASKS.exists() and (cache.job is None or cache.job.done()):
                cache.job = cache.worker.submit(read_tasks, now.date())
                cache.job_day = now.date()
            try:
                if SECRET.exists():
                    data = download(SECRET.read_text().strip())
                    result.update(today(data, now.date()))
                    ready = True
            except Exception:
                # Exceptions may contain the private address or event text.
                print("Calendar refresh failed", file=sys.stderr)
            if TASKS.exists() and cache.job_day == now.date():
                try:
                    writable = json.loads(TASKS.read_text()).get("scopes") == [WRITE_SCOPE]
                    result["tasks"] = expose_tasks(cache, cache.job.result(timeout=6), writable)
                    ready = True
                except Exception:
                    print("Tasks refresh failed", file=sys.stderr)
            if ready:
                cache.body = json.dumps(result).encode()
            cache.refresh = time.monotonic() + (295 if cache.body else 30)
        self.reply(200 if cache.body else 204, cache.body)

    def reply(self, status, body=b""):
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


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
        server.targets = {}
        server.worker = ThreadPoolExecutor(max_workers=1)
        server.job = None
        server.serve_forever()
