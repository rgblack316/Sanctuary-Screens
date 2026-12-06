from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from appearance import get_appearance, get_site
from core import CURRENCY, REGISTER_AUTH, db, hub, now_iso
from models import Service

router = APIRouter(prefix="/register")


def parse_date(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise HTTPException(422, f"Invalid service date '{value}'. Use YYYY-MM-DD.")


ServiceTime = Literal["AM", "PM"]


def tq(service_time: str) -> dict:
    """Records saved before AM/PM existed have no service_time; they count as AM."""
    return {"service_time": "PM"} if service_time == "PM" else {"service_time": {"$ne": "PM"}}


def key(d: str, t: str) -> dict:
    return {"service_date": d, **tq(t)}


def sort_key(d: dict):
    return (d["service_date"], d.get("service_time") or "AM")


class ServiceIn(BaseModel):
    service_time: ServiceTime = "AM"
    service_label: str = Field("", max_length=80)
    attendance: Optional[int] = Field(None, ge=0, le=1_000_000)
    offering: Optional[float] = Field(None, ge=0, le=1_000_000_000)
    comparison_service_date: Optional[str] = None
    comparison_service_time: Optional[ServiceTime] = None
    make_active: bool = True


class ActiveIn(BaseModel):
    service_date: str
    service_time: ServiceTime = "AM"


async def register_state() -> dict:
    meta = await db.register_state.find_one({"_id": "state"}) or {}
    cur = None
    if meta.get("active_service_date"):
        cur = await db.register_services.find_one(key(meta["active_service_date"], meta.get("active_service_time") or "AM"))
    if not cur:
        cur = max(await db.register_services.find().to_list(None), key=sort_key, default=None)
    appearance = await get_appearance("register")
    site = await get_site()
    if not cur:
        return {"currency": CURRENCY, "current": None, "previous": None, "comparison_service_date": None,
                "appearance": appearance, **site}
    current = Service.from_mongo(cur)
    comp = current.comparison_service_date
    prev = Service.from_mongo(await db.register_services.find_one(key(comp, current.comparison_service_time)))
    return {"currency": CURRENCY, "current": current.model_dump(),
            "previous": prev.model_dump() if prev else None, "comparison_service_date": comp,
            "comparison_service_time": current.comparison_service_time,
            "comparison_overridden": current.comparison_overridden,
            "appearance": appearance, **site}


@router.get("/display")
async def get_display():
    return await register_state()


@router.get("/services", dependencies=[REGISTER_AUTH])
async def list_services():
    docs = sorted(await db.register_services.find().to_list(None), key=sort_key, reverse=True)[:30]
    meta = await db.register_state.find_one({"_id": "state"}) or {}
    return {"services": [Service.from_mongo(d).model_dump() for d in docs],
            "active_service_date": meta.get("active_service_date"),
            "active_service_time": meta.get("active_service_time") or "AM"}


@router.get("/dates", dependencies=[REGISTER_AUTH])
async def list_dates():
    return {"dates": sorted(await db.register_services.distinct("service_date"))}


@router.delete("/services/{service_date}", dependencies=[REGISTER_AUTH])
async def delete_service(service_date: str, service_time: ServiceTime = "AM"):
    d = parse_date(service_date).isoformat()
    res = await db.register_services.delete_one(key(d, service_time))
    if not res.deleted_count:
        raise HTTPException(404, f"No {service_time} service record for {d}")
    meta = await db.register_state.find_one({"_id": "state"}) or {}
    if meta.get("active_service_date") == d and (meta.get("active_service_time") or "AM") == service_time:
        await db.register_state.update_one({"_id": "state"}, {"$set": {"active_service_date": None, "active_service_time": None}})
    async for s in db.register_services.find({"comparison_overridden": True, "comparison_service_date": d, **{"$or": [
            {"comparison_service_time": service_time}, *([{"comparison_service_time": {"$exists": False}}] if service_time == "AM" else [])]}}):
        t = s.get("service_time") or "AM"
        auto = (date.fromisoformat(s["service_date"]) - timedelta(days=7)).isoformat()
        await db.register_services.update_one({"_id": s["_id"]}, {"$set": {"comparison_service_date": auto, "comparison_service_time": t,
                                                                         "comparison_overridden": False}})
    state = await register_state()
    await hub.broadcast("register", state)
    return {"deleted": d, "service_time": service_time, "state": state}


@router.put("/services/{service_date}", dependencies=[REGISTER_AUTH])
async def upsert_service(service_date: str, body: ServiceIn):
    d = parse_date(service_date)
    t = body.service_time
    comp, comp_t, overridden = (d - timedelta(days=7)).isoformat(), t, False   # same service time, one week earlier
    if body.comparison_service_date:
        c = parse_date(body.comparison_service_date)
        ct = body.comparison_service_time or t
        if (c.isoformat(), ct) >= (d.isoformat(), t):
            raise HTTPException(422, "The comparison service must be earlier than this service.")
        if not await db.register_services.find_one(key(c.isoformat(), ct)):
            raise HTTPException(422, f"No {ct} service record exists for {c.isoformat()}.")
        comp, comp_t, overridden = c.isoformat(), ct, True
    svc = Service(service_date=d.isoformat(), service_time=t, service_label=body.service_label.strip(),
                  attendance=body.attendance,
                  offering=round(body.offering, 2) if body.offering is not None else None,
                  comparison_service_date=comp, comparison_service_time=comp_t, comparison_overridden=overridden,
                  updated_at=now_iso())
    await db.register_services.update_one(key(svc.service_date, t), {"$set": svc.to_mongo()}, upsert=True)
    if body.make_active:
        await db.register_state.update_one({"_id": "state"}, {"$set": {"active_service_date": svc.service_date,
                                                                       "active_service_time": t}}, upsert=True)
    state = await register_state()
    await hub.broadcast("register", state)
    return state


@router.post("/active", dependencies=[REGISTER_AUTH])
async def set_active(body: ActiveIn):
    d = parse_date(body.service_date).isoformat()
    if not await db.register_services.find_one(key(d, body.service_time)):
        raise HTTPException(404, f"No {body.service_time} service record for {d}")
    await db.register_state.update_one({"_id": "state"}, {"$set": {"active_service_date": d,
                                                                   "active_service_time": body.service_time}}, upsert=True)
    state = await register_state()
    await hub.broadcast("register", state)
    return state
