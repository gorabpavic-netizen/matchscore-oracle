# MatchScore Oracle

Nogometna analitička aplikacija s kalkulatorom, statistikom, skenerom, AI analizom i novom karticom **HT FT Predikt**.

## HT FT Predikt

- **Podaci**: ESPN javni nogometni API dohvaća se isključivo na poslužitelju (`src/features/htft/server/espnClient.server.ts`), uz raspored od jučer do +8 dana (`Europe/Zagreb`), prikaz narednih 7 dana i postupno punjenje povijesti od `2026-01-01` nadalje u lokalnu SQLite bazu (`.data/htft.sqlite`).
- **Izračun**: Poissonov model za 1. i 2. poluvrijeme s korekcijom 2. poluvremena prema stanju na poluvremenu, svih 9 HT/FT vjerojatnosti (zbroj 100 %), vjerojatnosti prijelaza te pravilom `PRESKOČI` ispod 8 poznatih poluvremena.
- **AI vijeće**: Pokreće se isključivo na klik korisnika na poslužitelju (`GEMINI_API_KEY` u okolini poslužitelja, nikada u pregledniku).
- **Testiranje**: Pokretanje jediničnih testova za izračun i ESPN parser:
  ```bash
  npx tsx --test src/features/htft/model/poissonHtFt.test.ts src/features/htft/server/espnParser.test.ts
  ```
