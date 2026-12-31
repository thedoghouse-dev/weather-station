import unittest
from datetime import date
from unittest.mock import Mock
from agenda import today, download, pending


def feed(*events):
    body = "BEGIN:VCALENDAR\nVERSION:2.0\n"
    for i, event in enumerate(events):
        body += f"BEGIN:VEVENT\nUID:{i}\n{event}\nEND:VEVENT\n"
    return (body + "END:VCALENDAR\n").encode()


class CalendarTests(unittest.TestCase):
    def test_pending_across_pages(self):
        def task(day, **extra):
            return {"status": "needsAction", "title": "Example", "due": day, **extra}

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
