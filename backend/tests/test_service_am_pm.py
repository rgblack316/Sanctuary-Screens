"""Offline tests: AM/PM services (Bible prepared lists, playout log, Register records)."""
from datetime import datetime

import pytest

from offline import auth, client, db, run  # noqa: F401

D = "2026-12-06"


@pytest.fixture(autouse=True)
def clean(client):
    for c in ("bible_prepared", "register_services", "register_state", "hymnal_songs", "pin_attempts"):
        run(client, db[c].delete_many, {})
    run(client, db.admin_config.delete_one, {"_id": "webhook"})
    yield


def prep(client, **kw):
    r = client.post("/api/bible/prepared", headers=auth(client), json={"service_date": D, "reference": "John 3:16", **kw})
    assert r.status_code == 200, r.text
    return r.json()


def items(client, t=None):
    params = {"service_date": D, **({"service_time": t} if t else {})}
    return client.get("/api/bible/prepared", params=params, headers=auth(client)).json()["items"]


def test_prepared_lists_are_separate_for_am_and_pm(client):
    prep(client, reference="John 3:16")                                    # default AM
    prep(client, reference="Psalm 23", service_time="PM")
    prep(client, reference="Romans 8:1", service_time="PM")
    assert [i["reference"] for i in items(client)] == ["John 3:16"]
    assert [i["reference"] for i in items(client, "AM")] == ["John 3:16"]
    assert [i["reference"] for i in items(client, "PM")] == ["Psalm 23", "Romans 8:1"]
    assert [i["sort_order"] for i in items(client, "PM")] == [0, 1]       # numbered per service


def test_old_items_without_a_time_count_as_am_and_move_stays_inside_one_service(client):
    run(client, db.bible_prepared.insert_one, {"service_date": D, "reference": "Old item", "title_or_note": "", "kind": "scripture", "sort_order": 0})
    a2 = prep(client, reference="AM two")
    pm = prep(client, reference="PM one", service_time="PM")
    assert [i["reference"] for i in items(client, "AM")] == ["Old item", "AM two"]
    moved = client.post(f"/api/bible/prepared/{a2['id']}/move", headers=auth(client), json={"direction": "up"}).json()["items"]
    assert [i["reference"] for i in moved] == ["AM two", "Old item"]
    pm_moved = client.post(f"/api/bible/prepared/{pm['id']}/move", headers=auth(client), json={"direction": "up"}).json()["items"]
    assert [i["reference"] for i in pm_moved] == ["PM one"]                # never swaps with an AM item


def test_item_can_be_moved_to_the_other_service(client):
    p = prep(client, reference="Psalm 23")
    r = client.put(f"/api/bible/prepared/{p['id']}", headers=auth(client),
                   json={"service_date": D, "service_time": "PM", "reference": "Psalm 23"})
    assert r.json()["service_time"] == "PM"
    assert items(client, "AM") == [] and len(items(client, "PM")) == 1


def test_webhook_logs_to_the_requested_or_clock_service(client):
    tok = client.post("/api/hooks/token", headers=auth(client, "settings")).json()["token"]
    h = {"Authorization": f"Bearer {tok}"}
    today = datetime.now().strftime("%Y-%m-%d")
    r = client.post("/api/hooks/bible", headers=h, json={"action": "hymn", "title": "Song A", "service": "PM"}).json()
    assert r["service"] == "PM" and r["logged"] is True
    client.post("/api/hooks/bible", headers=h, json={"action": "hymn", "title": "Song A", "service": "AM"})   # separate service, logged again
    client.post("/api/hooks/bible", headers=h, json={"action": "hymn", "title": "Song A", "service": "PM"})   # same service, once
    for t, n in (("AM", 1), ("PM", 1)):
        got = client.get("/api/bible/prepared", params={"service_date": today, "service_time": t}, headers=auth(client)).json()["items"]
        assert [(i["reference"], i["service_time"], i["played"]) for i in got] == [("Song A", t, True)] and n == 1
    auto = client.post("/api/hooks/bible", headers=h, json={"action": "hymn", "title": "Song B"}).json()
    assert auto["service"] == ("AM" if datetime.now().hour < 12 else "PM")
    assert client.post("/api/hooks/bible", headers=h, json={"action": "hymn", "title": "X", "service": "EVE"}).status_code == 422


# ---------- Register ----------

def reg(client, d, t, att, **kw):
    r = client.put(f"/api/register/services/{d}", headers=auth(client, "register"),
                   json={"service_time": t, "service_label": "Sunday", "attendance": att, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_am_and_pm_records_on_the_same_date(client):
    reg(client, "2026-11-29", "AM", 100)
    reg(client, "2026-11-29", "PM", 40)
    state = reg(client, D, "PM", 55)
    assert state["current"]["service_time"] == "PM"
    assert state["previous"]["attendance"] == 40 and state["comparison_service_time"] == "PM"   # PM compares with last week's PM
    state = reg(client, D, "AM", 120)
    assert state["previous"]["attendance"] == 100
    listed = client.get("/api/register/services", headers=auth(client, "register")).json()
    assert [(s["service_date"], s["service_time"]) for s in listed["services"]] == [
        (D, "PM"), (D, "AM"), ("2026-11-29", "PM"), ("2026-11-29", "AM")]
    assert listed["active_service_time"] == "AM"
    reg(client, D, "AM", 121)                                                                     # update, not duplicate
    assert len(client.get("/api/register/services", headers=auth(client, "register")).json()["services"]) == 4


def test_custom_comparison_activate_and_delete_by_time(client):
    reg(client, "2026-11-22", "AM", 90)
    reg(client, "2026-11-22", "PM", 30)
    reg(client, D, "AM", 100, comparison_service_date="2026-11-22", comparison_service_time="PM")
    state = client.get("/api/register/display").json()
    assert state["previous"]["attendance"] == 30 and state["comparison_overridden"] is True
    bad = client.put(f"/api/register/services/{D}", headers=auth(client, "register"),
                     json={"service_time": "AM", "comparison_service_date": D, "comparison_service_time": "PM"})
    assert bad.status_code == 422                                                                 # a later service is not "earlier"
    assert client.put(f"/api/register/services/{D}", headers=auth(client, "register"),
                      json={"service_time": "AM", "comparison_service_date": "2026-11-22", "comparison_service_time": "AM", "make_active": False}).status_code == 200
    r = client.delete("/api/register/services/2026-11-22", params={"service_time": "AM"}, headers=auth(client, "register"))
    assert r.status_code == 200                                                                   # PM record is untouched
    assert client.delete("/api/register/services/2026-11-22", params={"service_time": "AM"}, headers=auth(client, "register")).status_code == 404
    assert client.get("/api/register/display").json()["comparison_overridden"] is False          # fell back to auto
    reg(client, "2026-12-13", "PM", 5, make_active=False)
    r = client.post("/api/register/active", headers=auth(client, "register"), json={"service_date": "2026-12-13", "service_time": "PM"})
    assert r.json()["current"]["service_time"] == "PM"
    assert client.post("/api/register/active", headers=auth(client, "register"), json={"service_date": "2026-12-13"}).status_code == 404


def test_legacy_register_records_count_as_am(client):
    run(client, db.register_services.insert_one, {"service_date": "2026-11-29", "service_label": "Old", "attendance": 77,
                                                  "offering": None, "comparison_service_date": "2026-11-22",
                                                  "comparison_overridden": False, "updated_at": "2026-11-29T12:00:00"})
    state = reg(client, D, "AM", 80)
    assert state["current"]["service_time"] == "AM"
    state = client.post("/api/register/active", headers=auth(client, "register"), json={"service_date": "2026-11-29"}).json()
    assert state["current"]["attendance"] == 77 and state["current"]["service_time"] == "AM"
