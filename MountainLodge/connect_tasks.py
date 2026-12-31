"""Connect Tasks or Calendar separately over verified SSH."""
import argparse
import json
import subprocess
import sys
import time

from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import AuthorizedSession

SCOPE = "https://www.googleapis.com/auth/tasks"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("client")
    parser.add_argument("destination")
    parser.add_argument("-i", "--identity", required=True)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--complete", action="store_true", help="Allow marking tasks completed")
    modes.add_argument("--calendar", action="store_true", help="Connect Google Calendar for appointment entry")
    args = parser.parse_args()
    scopes = [SCOPE if args.complete else SCOPE + ".readonly"]
    endpoint = "https://tasks.googleapis.com/tasks/v1/users/@me/lists"
    name = "tasks"
    if args.calendar:
        scopes = ["https://www.googleapis.com/auth/calendar." + part
                  for part in ("events", "calendarlist.readonly")]
        endpoint = "https://www.googleapis.com/calendar/v3/users/me/calendarList"
        name = "calendar"
    flow = InstalledAppFlow.from_client_secrets_file(
        args.client, scopes, autogenerate_code_verifier=True)
    credentials = flow.run_local_server(
        host="127.0.0.1", port=0, authorization_prompt_message=None,
        success_message="Google responded. You can close this tab and return to Weather Hub setup.",
        timeout_seconds=600, prompt="consent", access_type="offline")
    if not credentials.refresh_token or set(credentials.granted_scopes or credentials.scopes) != set(scopes):
        sys.exit("A dedicated offline grant for the requested permissions is required.")
    with AuthorizedSession(credentials) as session:
        for attempt in range(41):
            response = session.get(endpoint,
                                   params={"fields": "kind"}, timeout=15)
            if response.status_code != 403:
                break
            if attempt == 0:
                details = response.json().get("error", {}).get("details", [])
                reason = next((item.get("reason") for item in details if item.get("reason")), "UNKNOWN")
                print(name, "authorization status:", reason, flush=True)
            if attempt < 40:
                time.sleep(15)
        if not response.ok:
            sys.exit(f"{name} API unavailable ({response.status_code}). Check API activation.")
    payload = {field: getattr(credentials, field) for field in
               ("client_id", "client_secret", "refresh_token")}
    payload["scopes"] = scopes
    subprocess.run(["ssh", "-i", args.identity, "-o", "BatchMode=yes", "-o",
                    "StrictHostKeyChecking=yes", "--", args.destination,
                    f"cd ~/weather-calendar && umask 077 && cat > {name}.new && mv {name}.new {name}.json"],
                   input=json.dumps(payload).encode(), check=True)
    print(name, "access verified and saved on the Hub.")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.exit("Connection failed: " + type(error).__name__)
