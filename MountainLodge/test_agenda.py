import unittest
from datetime import date
from agenda import today, download


def feed(*events):
    body = "BEGIN:VCALENDAR\nVERSION:2.0\n"
    for i, event in enumerate(events):
        body += f"BEGIN:VEVENT\nUID:{i}\n{event}\nEND:VEVENT\n"
    return (body + "END:VCALENDAR\n").encode()


class CalendarTests(unittest.TestCase):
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
