import json
from pathlib import Path
import sys

data = Path(sys.argv[1])
phone = sys.argv[2] == "iPhone"
events = []
segments = sorted((data / "Documents/CrashAtlas").glob("*/events-*.jsonl"))
assert segments, "Missing local reports"
for path in segments:
    raw = path.read_text()
    assert raw.endswith("\n")
    for marker in ["127.0.0.1", "fixture", "example.org", "private-marker", "Test site"]:
        assert marker not in raw
    records = [json.loads(line) for line in raw.splitlines()]
    header = records[0]
    assert header["kind"] == "session" and header["schema"] == 1
    assert header["bundle"] == "app.vesper.browser.ios"
    for event in records[1:]:
        assert event["kind"] == "event" and isinstance(event["sequence"], int)
        events.append(event["event"])
expected = {"launch", "welcomeFinished", "tabsOpened", "homeOpened"}
if phone:
    expected.update(["settingsOpened", "shortcutSaved", "loadStarted", "loadFinished", "searchSubmitted",
                     "downloadSaved", "tabClosed"])
    assert events.count("searchSubmitted") == 1, "Private navigation must not log a search"
    assert (data / "Documents/Downloads/fixture.txt").read_bytes() == b"Vesper download fixture\n"
assert expected.issubset(events), (expected - set(events), events)

store = (data / "Library/Application Support/Vesper/Library-1.json").read_text()
assert "private-marker" not in store and "Private page" not in store
library = json.loads(store)
assert library["didWelcome"]
if phone:
    assert any("127.0.0.1" in link["url"] for link in library["history"])
    assert any(link["title"] == "Test site" for link in library["shortcuts"])
else:
    assert library["resume"] is False and not library["session"]
print("PASS", sys.argv[2], "recorded", len(events), "safe events in", len(segments), "segments, private session excluded")
