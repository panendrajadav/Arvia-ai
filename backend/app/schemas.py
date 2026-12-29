from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID
from pydantic import BaseModel, Field
class PatientCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=200); nationality: str; origin_city: str | None = None; email: str | None = None
class CaseCreate(BaseModel):
    patient_id: UUID; preferred_city: str | None = None; budget_amount: Decimal | None = Field(default=None, ge=0); budget_currency: Literal["INR","USD","GBP","EUR"] = "INR"
class PreferencesUpdate(BaseModel):
    preferred_city: str | None = None; budget_amount: Decimal | None = Field(default=None, ge=0); budget_currency: Literal["INR","USD","GBP","EUR"] | None = None; accessibility_requirements: list[str] = []
class MedicalSummary(BaseModel):
    conditions: list[str] = []; medical_history: list[str] = []; medications: list[str] = []; procedures: list[str] = []; test_results: list[str] = []; potential_specialties: list[str] = []; missing_information: list[str] = []; uncertainty_notes: list[str] = []; clinician_review_required: bool = True
class CostItem(BaseModel):
    category: str; label: str; amount: Decimal | None = None; currency: str = "INR"; certainty: Literal["known","estimated","unknown"]
class CostEstimate(BaseModel):
    currency: str; items: list[CostItem]; known_total: Decimal; estimated_total: Decimal; unknown_categories: list[str] = []
class ChatRequest(BaseModel): message: str = Field(min_length=1, max_length=10000); session_id: UUID | None = None
class BookingRequest(BaseModel):
    case_id: UUID; resource_type: Literal["appointment","flight","hotel"]; resource_id: UUID; confirmed: bool = False; idempotency_key: str = Field(min_length=8, max_length=128)
class JourneyCreate(BaseModel):
    case_id: UUID; hospital_id: UUID | None = None; doctor_id: UUID | None = None; appointment_id: UUID | None = None; treatment_days: int = Field(default=14, ge=1, le=365)
class RescheduleRequest(BaseModel):
    case_id: UUID; appointment_id: UUID; new_start: datetime
class HandoffRequest(BaseModel):
    case_id: UUID; approved: bool = False
