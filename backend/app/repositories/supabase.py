from typing import Any
import httpx
from ..config import get_settings

class SupabaseRepository:
    def __init__(self):
        s=get_settings(); self.url=(s.supabase_url or '').rstrip('/'); self.key=s.supabase_service_role_key
    @property
    def configured(self): return bool(self.url and self.key)
    def select(self, table: str, params: dict[str,str] | None = None) -> list[dict[str,Any]]:
        if not self.configured: return []
        r=httpx.get(f'{self.url}/rest/v1/{table}',params={'select':'*',**(params or {})},headers={'apikey':self.key,'Authorization':f'Bearer {self.key}'},timeout=15)
        r.raise_for_status(); return r.json()

db=SupabaseRepository()
