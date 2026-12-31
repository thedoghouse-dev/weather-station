import unittest
from datetime import date, datetime
from unittest.mock import Mock, patch, MagicMock
from http.client import HTTPConnection
from http.server import HTTPServer
from threading import Thread
from agenda import today, download, pending, expose_tasks, Agenda, HOST, ORIGIN, ZONE, appointment, calendar_choices, local
import json


def feed(*events):
    body = "BEGIN:VCALENDAR\nVERSION:2.0\n"
    for i, event in enumerate(events):
        body += f"BEGIN:VEVENT\nUID:{i}\n{event}\nEND:VEVENT\n"
    return (body + "END:VCALENDAR\n").encode()


class CalendarTests(unittest.TestCase):
    def test_calendar_picker_and_dst(self):
        session = Mock()
        session.get.side_effect = [
            Mock(json=Mock(return_value={"items": [{"id": "a", "accessRole": "reader"},
                                                    {"id": "b", "accessRole": "owner"}], "nextPageToken": "next"})),
            Mock(json=Mock(return_value={"items": [{"id": "c", "accessRole": "writer"}]}))]
        self.assertEqual([c["id"] for c in calendar_choices(session).values()], ["b", "c"])
        day = date(2026, 3, 8)
        data = dict(title="Visit", due=day.isoformat(), start="01:30", end="03:30", allDay=False)
        body = appointment(data, day)
        self.assertTrue(body["start"]["dateTime"].endswith("-07:00"))
        self.assertTrue(body["end"]["dateTime"].endswith("-06:00"))
        for change in [dict(start="02:30"), dict(start="03:30"), dict(end="00:30"), dict(title="  ")]:
            with self.assertRaises(ValueError):
                appointment({**data, **change}, day)
        self.assertEqual(appointment({**data, "allDay": True}, day)["end"], {"date": "2026-03-09"})

    def test_appointment(self):
        with HTTPServer(("127.0.0.1", 0), Agenda) as server, patch("agenda.calendar_session") as auth:
            session = MagicMock()
            auth.return_value.__enter__.return_value = session
            day = server.key = datetime.now(ZONE).date()
            tomorrow = date.fromordinal(day.toordinal()+1)
            server.calendars = {"one": {"id": "a"}, "two": {"id": "b/c"}}
            server.body = json.dumps(dict(calendars=[dict(key=k) for k in server.calendars],
                                          events=[], until=int(local(tomorrow).timestamp()*1000))).encode()

            def send(key="two", due=day, all_day=False, origin=ORIGIN):
                thread = Thread(target=server.handle_request)
                thread.start()
                conn = HTTPConnection(*server.server_address, timeout=3)
                payload = dict(list=key, title="Lunch", due=due.isoformat(), allDay=all_day, start="12:00", end="13:00")
                conn.request("POST", "/appointment", json.dumps(payload),
                             {"Content-Type": "text/plain", "Host": HOST, "Origin": origin})
                response = conn.getresponse()
                response.read()
                conn.close()
                thread.join()
                return response.status

            self.assertEqual(send(origin="https://example.org"), 403)
            self.assertEqual(send("unknown"), 409)
            auth.assert_not_called()
            session.post.side_effect = lambda url, **kw: Mock(json=Mock(return_value=kw["json"]))
            self.assertEqual(send(), 201)
            self.assertTrue(session.post.call_args.args[0].endswith("/calendars/b%2Fc/events"))
            self.assertEqual(json.loads(server.body)["events"][0]["title"], "Lunch")
            self.assertEqual(send(), 409)
            self.assertEqual(send("one", tomorrow, True), 201)
            self.assertEqual(len(json.loads(server.body)["events"]), 1)
            session.post.side_effect = TimeoutError
            key = json.loads(server.body)["calendars"][0]["key"]
            self.assertEqual(send(key), 502)
            self.assertEqual(send(key), 409)

    def test_insert(self):
        with HTTPServer(("127.0.0.1", 0), Agenda) as server, patch("agenda.task_session") as auth:
            session = MagicMock()
            auth.return_value.__enter__.return_value = session
            server.key = datetime.now(ZONE).date()
            server.groups = {"one": {"id": "a"}, "two": {"id": "b/c"}}
            server.targets = {}
            server.body = json.dumps(dict(lists=[dict(key=k) for k in server.groups], tasks=[])).encode()

            def send(key="two", title="  Test  ", due=server.key.isoformat(), origin=ORIGIN):
                thread = Thread(target=server.handle_request)
                thread.start()
                conn = HTTPConnection(*server.server_address, timeout=3)
                conn.request("POST", "/create", json.dumps(dict(list=key, title=title, due=due)),
                             {"Content-Type": "text/plain", "Host": HOST, "Origin": origin})
                response = conn.getresponse()
                response.read()
                conn.close()
                thread.join()
                return response.status

            self.assertEqual(send(origin="https://example.org"), 403)
            self.assertEqual(send(key="bad"), 409)
            self.assertEqual(send(title=" "), 400)
            self.assertEqual(send(due="2000-01-01"), 400)
            auth.assert_not_called()
            session.post.return_value.json.return_value = {"id": "new"}
            self.assertEqual(send(), 201)
            auth.assert_called_once_with(write=True)
            session.post.assert_called_once_with(
                "https://tasks.googleapis.com/tasks/v1/lists/b%2Fc/tasks",
                json={"title": "Test", "due": server.key.isoformat()+"T00:00:00.000Z"},
                timeout=12, allow_redirects=False)
            task = json.loads(server.body)["tasks"][0]
            self.assertEqual(server.targets[task["action"]][:2], ("b/c", "new"))
            self.assertEqual(send(), 409)
            self.assertEqual(send("one", due="2099-01-01"), 201)
            self.assertEqual(len(json.loads(server.body)["tasks"]), 1)
            session.post.side_effect = TimeoutError
            key = json.loads(server.body)["lists"][0]["key"]
            self.assertEqual(send(key), 502)
            self.assertEqual(send(key), 409)

    def test_completion(self):
        with HTTPServer(("127.0.0.1", 0), Agenda) as server, patch("agenda.task_session") as auth:
            session = MagicMock()
            auth.return_value.__enter__.return_value = session
            server.key = datetime.now(ZONE).date()
            target = ("a/b", "c+d", "version")
            self.assertEqual(expose_tasks(server, [dict(target=target)], False), [{}])
            tasks = expose_tasks(server, [dict(target=target)], True)
            key = tasks[0]["action"]
            server.body = json.dumps(dict(tasks=tasks)).encode()

            def send(token, origin=ORIGIN):
                thread = Thread(target=server.handle_request)
                thread.start()
                conn = HTTPConnection(*server.server_address, timeout=3)
                conn.request("POST", "/complete", token,
                             {"Content-Type": "text/plain", "Host": HOST, "Origin": origin})
                status = conn.getresponse().status
                conn.close()
                thread.join()
                return status

            self.assertEqual(send(key, "https://example.org"), 403)
            self.assertEqual(send("x"*32), 409)
            auth.assert_not_called()
            session.patch.return_value.json.return_value = {"status": "needsAction"}
            self.assertEqual(send(key), 502)
            self.assertIn(key, server.targets)
            session.patch.return_value.json.return_value = {"status": "completed"}
            self.assertEqual(send(key), 204)
            session.patch.assert_called_with(
                "https://tasks.googleapis.com/tasks/v1/lists/a%2Fb/tasks/c%2Bd",
                json={"status": "completed"}, timeout=12, headers={"If-Match": "version"})
            self.assertEqual(json.loads(server.body)["tasks"], [])
            self.assertEqual(send(key), 409)

    def test_pending_across_pages(self):
        def task(day, **extra):
            return {"id": "item", "status": "needsAction", "title": "Example", "due": day, **extra}

        session = Mock()
        pages = [
            {"items": [{"id": "a"}], "nextPageToken": "more"},
            {"items": [task("2026-12-30T00:00:00Z"), task(None), task("2026-12-31"),
                       task("2026-12-28", status="completed"), task("2026-12-28", deleted=True),
                       task("2026-12-28", hidden=True)], "nextPageToken": "next"},
            {"items": [task("2026-12-27", deadline={"date": {"year": 2026, "month": 12, "day": 30}})]},
            {"items": [{"id": "b"}]},
            {"items": [task(None, deadline={"date": {"year": 2026, "month": 12, "day": 29}})]},
        ]
        session.get.side_effect = [Mock(json=Mock(return_value=page)) for page in pages]
        result = pending(session, date(2026, 12, 30))
        self.assertEqual([(t["due"], t["overdue"]) for t in result],
                         [("2026-12-27", True), ("2026-12-29", True), ("2026-12-30", False)])

    def test_day(self):
        result = today(feed(
            "DTSTART:20260307T160000Z\nDTEND:20260307T170000Z\nRRULE:FREQ=DAILY;COUNT=3\nSUMMARY:Daily",
            "DTSTART;VALUE=DATE:20260308\nDTEND;VALUE=DATE:20260309\nSUMMARY:Birthday",
            "DTSTART:20260308T060000Z\nDTEND:20260308T080000Z\nSUMMARY:Overnight",
            "DTSTART:20260308T150000Z\nSTATUS:CANCELLED",
            "DTSTART:20260309T060000Z\nSUMMARY:Tomorrow",
        ), date(2026, 3, 8))
        self.assertEqual([e["title"] for e in result["events"]], ["Birthday", "Overnight", "Daily"])
        self.assertEqual(result["until"]-result["events"][0]["start"], 23*3600000)

    def test_empty(self):
        self.assertEqual(today(feed(), date.today())["events"], [])

    def test_private_google_only(self):
        for url in ["https://example.org", "https://calendar.google.com/calendar/ical/a/public/basic.ics"]:
            with self.assertRaises(ValueError):
                download(url)
