from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4
class Store:
    def __init__(self): self.tables: dict[str, dict[UUID, dict[str, Any]]] = defaultdict(dict); self.idempotency = {}; self.conversations = {}; self.seed()
    def add(self, table: str, **row):
        row.setdefault("id", uuid4()); row.setdefault("created_at", datetime.now(timezone.utc)); self.tables[table][row["id"]] = row; return row
    def get(self, table: str, item_id: UUID): return self.tables[table].get(item_id)
    def seed(self):
        cities = ["Hyderabad","Bengaluru","Delhi","Chennai","Mumbai"]; specialties = ["Cardiology","Neurology","Orthopaedics","Oncology","Gastroenterology"]
        for city in cities:
            for i in range(3): self.add("hospitals", name=f"Synthetic {city} Medical Centre {i+1}", city=city, synthetic=True, facilities=["ICU","Diagnostics","Rehabilitation"])
            for i in range(5): self.add("hotels", name=f"Synthetic {city} Stay {i+1}", city=city, synthetic=True, stars=3+(i%3), nightly_rate=Decimal(2500+i*1800), distance_km=Decimal(1+i))
        hospitals = list(self.tables["hospitals"].values())
        for i in range(30): self.add("doctors", name=f"Dr. Synthetic {i+1:02d}", specialty=specialties[i%5], city=cities[i%5], hospital_id=hospitals[i%len(hospitals)]["id"], consultation_fee=Decimal(1500+i*100), synthetic=True)
        for i in range(150):
            d = list(self.tables["doctors"].values())[i%30]; self.add("appointments", doctor_id=d["id"], hospital_id=d["hospital_id"], starts_at=datetime.now(timezone.utc)+timedelta(days=10+i//3), status="available", synthetic=True)
        for i in range(100): self.add("flights", origin=["LHR","JFK","DXB","FRA","YYZ"][i%5], destination="HYD", departure=date.today()+timedelta(days=20+i), return_date=date.today()+timedelta(days=40+i), price=Decimal(550+(i%7)*90), currency="USD", synthetic=True)
        for i in range(15): self.add("transportation", city=cities[i%5], mode=["airport_transfer","taxi","accessible_van"][i%3], price=Decimal(800+i*50), currency="INR", synthetic=True)
        for i, h in enumerate(hospitals):
            q=self.add("quotations", hospital_id=h["id"], quote_version="synthetic-v1", status="received", synthetic=True)
            categories=["consultation","treatment","diagnostics","room_icu","medication_anaesthesia","rehabilitation_follow_up","additional_services"]
            for j, category in enumerate(categories):
                self.add("quotation_items", quotation_id=q["id"], category=category, label=category.replace("_"," ").title(), amount=None if (i+j)%5==0 else Decimal(25000+j*7500+i*1000), currency="INR", inclusion_status="unspecified" if (i+j)%5==0 else ("included" if j%3 else "excluded"), notes="Synthetic quotation")
        for nationality in ["United Kingdom","United States","UAE","Germany","Canada"]:
            req=self.add("visa_requirements", nationality=nationality, visa_type="medical", disclaimer="Synthetic prototype requirement; verify with official authorities.", synthetic=True)
            for label in ["Passport copy","Medical invitation letter","Hospital appointment confirmation","Proof of funds","Travel insurance"]: self.add("visa_checklist", requirement_id=req["id"], label=label, required=True)
store = Store()
