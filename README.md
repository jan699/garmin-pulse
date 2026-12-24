# Garmin Pulse

Osobní webová aplikace ve stylu **Garmin Connect** pro přehled denního zdraví, regenerace, aktivit a dlouhodobých trendů.

## Funkce
- **Můj den:** Body Battery (včetně intradenní křivky), Spánek (fáze Hluboký/Lehký/REM/Bdění + Sleep Score), Připravenost k tréninku & HRV trend, Tepová frekvence, Celodenní stres, Kroky & intenzivní minuty.
- **Aktivity & Detail aktivity:** filtrování podle sportu, vyhledávání, řazení, detail s mapou GPS trasy, průběhem tepu, výškovým profilem, HR zónami a mezičasy.
- **Trendy a statistiky:** týdenní objem, rozložení sportů, vývoj klidového tepu a spánku, 90denní kalendář konzistence.
- **Dva zdroje dat (které se čistě slučují):**
  1. **Přímý Garmin Connect Sync** (`garminconnect`, včetně 2FA/MFA a lokálního uložení OAuth tokenů).
  2. **Import Garmin Data Exportu (`.zip`, `.json`, `.fit`)** z `garmin.com/account/datamanagement/exportdata`.

## Spuštění
```bash
# Volitelně pro přímý Garmin Connect sync a pokročilé .fit parsování:
pip install -r backend/requirements.txt

# Spuštění lokálního serveru (backend + frontend na jednom portu):
python3 backend/server.py
```
Poté otevři `http://localhost:8787`.
