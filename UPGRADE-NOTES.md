# ScoreOracle – upute

## Pokretanje

Instalirajte Bun, zatim `bun install` i `bun run dev`. Testovi: `bun run test`. Izrada: `bun run build`.
Aplikacija radi bez ikakvih dodatnih postavki.

## API-Football

Ključ zalijepite u Postavke → API-Football. Čuva se samo dok je kartica preglednika otvorena.
Otvorite Utakmice: današnje utakmice i prognoze učitavaju se same.

- Besplatni paket: 100 zahtjeva dnevno, 10 u minuti. Utakmice se učitavaju dan po dan, a kvote utakmicu po utakmicu.
- Plaćeni paket: kvote se učitavaju za cijelu ligu odjednom, moguć je i cijeli tjedan.
- Kad nema kvota kladionica, prognoza se procjenjuje iz prosjeka golova timova i to je jasno označeno.
- Stvarni rezultati (nakon 90 minuta) upisuju se u Povijest kad je otvorite.

## Izračun

Provjereno na 9.131 stvarnoj utakmici (9 liga, sezone 2022/23 – 2024/25, football-data.co.uk):

|                        | Staro  | Novo   |
| ---------------------- | ------ | ------ |
| Pogođen ishod (1X2)    | 41,9 % | 51,8 % |
| Pogođen točan rezultat | 13,2 % | 13,1 % |
| Udio prognoza 1-1      | 65 %   | 29 %   |

Postavke su birane na sezonama 2022/23 i 2023/24. Na odvojenoj sezoni 2024/25: ishod 51,7 % (staro 42,1 %), točan rezultat 13,8 % (staro 13,5 %).
Točan rezultat ostaje teško pogoditi. Prognoze su procjene, ne jamstvo.

## Oblak (nije obavezno)

Povijest se čuva u pregledniku. Za kopiju u oblaku povežite Lovable Cloud, primijenite priloženu migraciju iz `drizzle/migrations` i dopustite anonimne račune.
