# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Ile mam kasy** (dawniej „Budżet domowy”) — Flask + PostgreSQL web app for personal finance management. Features: bank account tracking, import wyciągów z ING, mBanku, Pekao, Millennium, Revoluta i PKO BP (CSV/PDF/HTML, z automatyczną detekcją banku i formatu), transaction categorization, recurring/planned transactions, internal transfers, dashboard z Net Worth i zakładka Raporty (oba na Chart.js), publiczna rejestracja użytkowników. Codebase and UI are in **Polish**.

## Zasady pracy nad tym repo

Wytyczne behawioralne ograniczające typowe błędy przy zmianach w kodzie. Nastawione na ostrożność kosztem szybkości — dla trywialnych zadań (literówka, jednolinijkowa zmiana) użyj zdrowego rozsądku, nie trzeba całej ceremonii.

### Myśl, zanim zaczniesz kodować

- Nazwij założenia wprost. Jeśli istnieje kilka interpretacji — przedstaw je, nie wybieraj po cichu.
- Jeśli istnieje prostsze rozwiązanie — powiedz to. Kontruj, gdy jest ku temu powód.
- Jeśli coś jest niejasne — zatrzymaj się i zapytaj, zamiast zgadywać. Dotyczy to zwłaszcza kwot, przypisania kont i przelewów wewnętrznych — złe założenie tutaj oznacza błędne dane finansowe, nie tylko brzydki kod.

### Zmiany chirurgiczne

- Dotykaj tylko tego, co konieczne. Każda zmieniona linia powinna wynikać wprost z zadania.
- Nie „poprawiaj” sąsiedniego kodu, komentarzy ani formatowania przy okazji. Trzymaj się istniejącego stylu i granic warstw (Models → Services → Blueprints, patrz Services Layer Contract).
- Zauważony niepowiązany martwy kod — zgłoś, nie usuwaj. Wyjątek: importy/zmienne/funkcje osierocone przez Twoje własne zmiany usuń.

### Cel z kryterium weryfikacji

Przed wieloetapowym zadaniem podaj krótki plan z jawnym sprawdzeniem każdego kroku:

```
1. [krok] → weryfikacja: [jak sprawdzę, że działa]
2. [krok] → weryfikacja: [jak sprawdzę, że działa]
```

Przekładaj polecenia na weryfikowalne cele: „napraw bug” → „napisz test odtwarzający błąd, potem spraw, by przechodził”. Jest to spójne z workflow TDD (RED → GREEN → REFACTOR) opisanym w sekcji Testing.

### Test prostoty

Zanim uznasz zmianę za gotową, zadaj sobie pytanie: „Czy senior powiedziałby, że to przekombinowane?”. Jeśli tak — uprość. Bez spekulacyjnych abstrakcji, konfigurowalności, której nikt nie zamawiał, ani obsługi scenariuszy, które nie mogą wystąpić.

## Commands

```bash
# Run
python run.py                    # Dev server on http://localhost:5000

# Database
flask db migrate -m "message"   # Generate migration after model changes
flask db upgrade                 # Apply pending migrations
flask db downgrade               # Rollback last migration (dev only)
flask seed                       # Populate DB with default_user + test data

# CLI tasks
flask process-scheduled          # Wyłącza zakończone harmonogramy (nic nie księguje — wystąpienia potwierdza użytkownik)
flask fetch-rates                # Kursy NBP (tabela A) od ostatniego zapisanego dnia; pierwsze
                                 #   uruchomienie dociąga historię od 2002 (~200 tys. wierszy, ~40 s)
flask reset-password             # Ustawia nowe hasło użytkownika (jedyna droga odzyskania
                                 #   konta — aplikacja nie wysyła maili)
flask seed-demo                  # Odtwarza konto demo od zera (idempotentne — pod nocny timer)
flask feedback-list              # Wypisuje uwagi użytkowników (jedyna droga odczytu)
flask feedback-delete --id N     # Kasuje zgłoszenie na stałe
flask receipt-samples-purge      # Kasuje próbki paragonów starsze niż 30 dni (timer)
flask receipt-samples-list       # Ścieżki próbek paragonów (jedyna droga odczytu)
flask fix-transfer-contractors   # Ujednolica nazwy kontrahentów „Moje konto: X” z nazwami ich kont
                                 #   (dane sprzed przemianowywania przy zmianie nazwy konta);
                                 #   --dry-run pokazuje zmiany bez zapisu, idempotentne

# Tests
pytest                           # Run all tests (~430 testów w 39 plikach; ok. 2 minuty lokalnie)
npm test                         # Testy JS (vitest): liczenie na Dashboardzie i w Raportach
npm run zmierz-paragony -- <folder>  # Trafność rozbioru paragonów na oznaczonych plikach (patrz Paragony)
npm run build:css                # Przebudowa app/static/tailwind.css (po zmianie klas Tailwinda)
pytest tests/test_file.py        # Single file
pytest tests/test_file.py::test_name -vv --tb=long  # Single test, verbose
```

## Setup

```bash
python -m venv venv && venv\Scripts\activate
pip install -r requirements.txt -r requirements-dev.txt
# Edit .env: DATABASE_URL=postgresql://postgres:PASSWORD@localhost:5432/budget_db
#            SECRET_KEY=...           (opcjonalny; fallback 'dev-key-123' w config.py)
#            LOG_LEVEL=DEBUG|INFO|... (opcjonalny; domyślnie INFO — patrz Logging & Diagnostyka)
#            ENABLE_DEV_RESET=1       (opcjonalny; włącza destrukcyjny endpoint /api/dev/reset poza debug/test)
#            TRUST_PROXY=1            (opcjonalny; TYLKO za reverse proxy — patrz niżej)
#            APP_ADMIN_NAME=...       (opcjonalny; administrator danych na stronach Regulamin/RODO)
#            APP_CONTACT_EMAIL=...    (opcjonalny; adres kontaktowy na tych stronach)
#            SITE_URL=...             (opcjonalny; domyślnie https://ilemamkasy.pl — canonical, sitemap.xml, robots.txt)
#            DEMO_ENABLED=1           (opcjonalny; pokazuje przycisk „Zobacz demo" — patrz Konto demo)
#            DEMO_USERNAME=/DEMO_PASSWORD=  (opcjonalne; domyślnie demo / demo-do-ogladania)
flask db upgrade
flask seed
```

Default dev credentials after `flask seed`: **default_user / password**. Hasło zapomniane → `flask reset-password`.

## Tech Stack

- **Backend**: Python 3.12+, Flask 3.1.3, SQLAlchemy 2.0 (`Mapped` type hints), Flask-Migrate
- **Database**: PostgreSQL (prod), in-memory SQLite (tests via `tests/conftest.py`)
- **Auth**: Flask-Login + Flask-Limiter (limity per-IP na `/api/login` i `/api/register`)
- **Serialization**: Marshmallow
- **Parsowanie wyciągów**: PyMuPDF (PDF), BeautifulSoup4 (HTML mBanku), `csv` ze stdlib
- **Frontend**: Jinja2 (jeden szablon `base.html` = SPA z zakładkami) + Tailwind CSS + Chart.js (dashboard i Raporty) + driver.js (samouczek) — wszystko serwowane z `app/static`, **bez zewnętrznych CDN** (adres IP użytkownika nie trafia do obcych dostawców; pilnuje `tests/test_zasoby_lokalne.py`):
  - Tailwind 3.4.17 budowany lokalnie: `npm run build:css` → `app/static/tailwind.css`. Plik jest **commitowany** (serwer niczego nie buduje), a CI (`jakosc.yml`) sprawdza, że jest aktualny — po dodaniu klasy w szablonie albo module JS przebuduj go. Nie sklejaj klas w locie (`'bg-' + kolor`) — skaner ich nie znajdzie. Link do `tailwind.css` stoi **ostatni w `<head>`**, tam gdzie style doklejał dawny skrypt z CDN; inna kolejność zmienia kaskadę względem `classical.css`.
  - Chart.js i driver.js w `app/static/vendor/` (wersja w nazwie pliku); czcionki Lora i Cormorant Garamond w `app/static/fonts/` (`fonts.css`).

## Architecture

Three-layer design: **Models → Services → Blueprints**

```
app/
├── models.py          # SQLAlchemy ORM: User, Account, Transaction, Category, Contractor,
│                      #   TransactionSplit, TransactionStaging,
│                      #   RecurringTransaction, PlannedTransaction, Budget, StatementImport
├── schemas.py         # Marshmallow serializers (request/response validation)
├── cli.py             # Flask CLI commands
├── services/          # Business logic — decoupled from HTTP/Flask
│   ├── budget_service.py           # Core CRUD, przelewy, poczekalnia importu, uzgadnianie salda
│   ├── budget_plan_service.py      # Plan miesieczny vs wykonanie (zakladka Budzet)
│   ├── statement_parsers.py        # detect_bank_and_format + wszystkie parsery (CSV/PDF/HTML)
│   ├── import_history_service.py   # Historia importów (model StatementImport)
│   ├── init_service.py             # Payload dla GET /api/init (cały stan frontu)
│   ├── transaction_service.py      # Edycja i usuwanie transakcji (pojedyncze i zbiorcze)
│   ├── recurring_service.py        # Recurring transaction execution
│   ├── planned_transaction_service.py
│   └── *.py                        # Category, Contractor, Account, Auth services
├── blueprints/        # HTTP layer — route handlers call services, translate exceptions to HTTP
│   ├── import_bp.py   # Upload wyciągu → staging approval flow; mapa STATEMENT_PARSERS
│   ├── transactions_bp.py
│   ├── budget_bp.py   # Plan budzetu: GET/PUT/DELETE /api/budgets/<rok>/<miesiac>
│   └── *.py           # auth, accounts, categories, contractors, recurring, planned, home
└── templates/         # base.html (cała aplikacja) + reconcile_modal.html
```

### Services Layer Contract

- Accept primitive types (int, dict, Decimal); return model objects or raise `ValueError`
- Właścicielem danych jest `user_token: str` (nie `user_id`) — bierz go pierwszym argumentem i filtruj nim **każde** zapytanie o cudzy obiekt po ID. To jedyna bariera przed IDOR; blueprint jej nie doda
- Own their DB transaction: `db.session.commit()` on success, `db.session.rollback()` in except
- Blueprints catch `ValueError` and return appropriate HTTP status codes

### Key Patterns

**Import wyciągów** (2-stage):

1. Parse → save to `TransactionStaging` with auto-categorization (contractor matching, internal transfer detection)
2. User reviews pending staging rows → approves → moves to `Transaction`, updates account balance

Oba etapy żyją w zakładce **Import** (identyfikator wewnętrzny `staging`; `02_import.js` + `03_staging.js`, ukryta na telefonie jak Raporty, „Widok konta” na niej ukryty). Wgrywanie jest na stronie, bez okna: przycisk, cały folder albo przeciągnięcie plików. „Ustawienia ręczne” (bank, konto) działają tylko przy jednym pliku — przy kilku konto rozpoznaje się wyłącznie po numerze rachunku. Parser pliku bez numeru, gdy konta nie wskazano, rzuca `BrakKontaError` (podklasa `ValueError` z `statement_parsers.py`), a blueprint dokłada do odpowiedzi 400 `needs_account` — lista wyników pokazuje wtedy przy pliku wybór konta i „Wgraj ponownie”.

Bank i format rozpoznaje `detect_bank_and_format()` (`statement_parsers.py`) **po zawartości pliku, nie po rozszerzeniu**. Mapa `STATEMENT_PARSERS` w `import_bp.py:26` wiąże parę `(bank, format)` z parserem i trybem wejścia (`'text'` po zdekodowaniu / `'bytes'` surowo):

| Bank | CSV | PDF | HTML |
| ---- | --- | --- | ---- |
| ING Bank Śląski | ✅ | ✅ | — |
| mBank | ✅ | ✅ | ✅ |
| Pekao SA | ✅ | — | — |
| Bank Millennium | ✅ | — | — |
| Revolut | ✅ | — | — |
| PKO BP | ✅ | — | — |

mBank ma dwa eksporty HTML o różnym układzie kolumn: „Lista operacji” (`'html'`, `parse_mbank_html`; kolumny Data operacji | Opis | Rachunek | Kategoria | Kwota) i „Elektroniczne zestawienie operacji” (`'html-zest'`, `parse_mbank_zestawienie_html`; Data księgowania | Data operacji | Opis | Kwota | Saldo po operacji — bez kategorii, numer rachunku w nagłówku ze spacjami). Drugi pojawił się na rachunku celowym w listopadzie 2026; zwykły parser wziąłby w nim saldo za kwotę, dlatego detekcja rozróżnia je po nagłówku. Ręczny wybór zna tylko jedno „mBank (HTML)” — `import_manual` rozstrzyga wariant po zawartości.

Pekao CSV nie ma numeru rachunku w nagłówku — `extract_statement_ibans` bierze go z pierwszego wiersza (rachunek źródłowy przy wydatku, docelowy przy wpływie). TXT z Pekao niesie te same dane minus adres kontrahenta, więc świadomie nie jest obsługiwany.

Millennium: obsługiwany tylko CSV — HTML i „XLS” (to ten sam HTML) oraz PDF niosą te same dane w gorszej postaci; detekcja rozpoznaje je, żeby zwrócić „format nieobsługiwany” zamiast wpuścić plik do parsera ING. Nagłówek CSV i PDF Millennium zawiera znaczniki ING (`Data transakcji`, `Lista transakcji`), dlatego Millennium sprawdzany jest przed ING; kolizje pilnuje `test_detekcja_kazdy_bank_rozpoznany_jako_swoj` — nowy bank = nowy wiersz w tym teście. Pola wielowierszowe Millennium sklejone są ` ` (w kontrahencie po nim jest adres). Jeden plik CSV może obejmować kilka rachunków — wtedy konto ustala się dla każdego wiersza po kolumnie `Numer rachunku/karty`, a wiersze rachunku bez konta w aplikacji są pomijane (jak w wielokontowym ING); `extract_statement_ibans` zwraca numer tylko przy jednym rachunku w pliku.

Revolut: jeden plik = jedno subkonto walutowe (subkonta dzielą litewski IBAN, a CSV nie ma numeru rachunku), więc konto wybiera użytkownik, a kolumna `Waluta` musi zgadzać się z walutą konta. PDF rozpoznawany tylko po to, żeby zwrócić „format nieobsługiwany". Data = data realizacji; wiersze niezakończone pomijane; `Opłata` to osobna transakcja. **Tytuł niesie znacznik czasu rozpoczęcia** (`Płatność kartą 2026-05-26 15:19:27`) z dwóch powodów: deduplikacja importu porównuje (data, kwota, tytuł, konto), więc dwie identyczne płatności tego samego dnia zlałyby się w jedną; a obie nogi wymiany walut mają ten sam znacznik, po którym są parowane. Wymianę parser sam oznacza jako przelew (`transfer_account_id` w wyniku parsera → `_internal_transfer_proposal`), wskazując subkonto tego samego `bank_name` w drugiej walucie — tylko gdy jest jednoznaczne. Opis w pliku waluty docelowej („Wymiana na EUR" w pliku EUR) nie mówi, skąd przyszły pieniądze, więc przy kilku subkontach rozstrzyga druga noga o tym samym tytule, jeśli jest już w transakcjach albo poczekalni (#216); a noga wgrana wcześniej bez propozycji dostaje ją, gdy przyjdzie plik drugiej strony (`_propose_transfer_on_waiting_leg`) — kolejność plików nie decyduje o wyniku.

PKO BP: obsługiwany tylko CSV z serwisu internetowego (windows-1250, przecinek). Plik nie ma numeru własnego rachunku — „Rachunek odbiorcy/nadawcy” to zawsze druga strona — więc konto wybiera użytkownik, a kolumna `Waluta` musi zgadzać się z walutą konta. Data = **„Data waluty”**: to dzień transakcji (przy kartach równy „Data wykonania operacji”), a „Data operacji” to dzień zaksięgowania, 1–2 dni później. Znak bierze się z kwoty — typ „Przelew na telefon przychodz.” bywa wydatkiem. Opis to do pięciu nienazwanych kolumn „Etykieta: wartość”; operacje kartą i BLIK-iem w sieci mają w „Tytuł” numer referencyjny, więc tytułem jest typ transakcji, a kontrahentem adres z „Lokalizacja”. Z tytułu przelewu na telefon parser wycina dopisek „OD: … DO: …” z numerami telefonów. Bank nie publikuje opisu tego formatu, a API PKO (PolishAPI) jest tylko dla podmiotów z licencją KNF — wzorcem jest wyłącznie prawdziwy eksport.

Nowy format = parser w `statement_parsers.py` + jeden wpis w tej mapie.

**Wyciąg na złe konto** (#181): oba tryby importu (automatyczny i z ręcznie wskazanym bankiem) przepuszczają plik przez `resolve_statement_account` — numer rachunku z wyciągu musi zgadzać się z wybranym kontem. Nie da się tego sprawdzić, gdy plik nie niesie numeru (jednokontowy CSV ING, Revolut, PKO BP) albo konto go nie ma; wtedy pomyłkę cofa „Odrzuć wszystkie": `clear_pending_staging` kasuje razem z poczekalnią wpis `StatementImport` kont, które nie mają żadnej transakcji z `origin` `import`/`unknown`. Bez tego pomyłkowy wpis na stałe wyłączałby temu kontu lustra przelewów.

Poza „Odrzuć wszystkie" poczekalnia odrzuca precyzyjnie: jeden wiersz (`DELETE /api/staging/<id>`), cały wgrany plik (`/api/staging/batch/<batch_id>`, po `TransactionStaging.import_batch_id` = `StatementImport.batch_id`) i wszystko z jednego konta (`/api/staging/account/<id>` — część pliku wielokontowego na złym koncie). Wszystkie trzy idą przez `_odrzuc_oczekujace` z tą samą regułą #181: wpis historii znika, gdy konto nie ma już ani wiersza w poczekalni, ani transakcji z `origin` `import`/`unknown`. Wiersz pominięty przy wgraniu jako duplikat należy do pliku, który go wniósł **pierwszy** — odrzucenie starszego z nakładających się wyciągów jednego konta zabiera też wspólne operacje (naprawa: wgrać młodszy ponownie). Wiersze sprzed kolumny mają `import_batch_id` NULL.

**Kategoria z banku** (Pekao CSV, mBank CSV/HTML; #192): parser oddaje ją jako `bank_category`, a poczekalnia trzyma surową nazwę w `TransactionStaging.bank_category`. Podpowiada kategorię aplikacji **tylko przy dokładnej zgodności nazwy** (bez wielkości liter) i typu ze znakiem kwoty (`expense`/`income` — nigdy `transfer`); brak odpowiednika = brak podpowiedzi, nic nie jest tworzone. Uzupełnia jedynie lukę: przelew wewnętrzny i kategoria domyślna kontrahenta wygrywają. Surowa nazwa jest zapisywana, bo `reanalyze_all_staging` musi ją ponownie dopasować po dodaniu kategorii przez użytkownika. Każdy import zapisuje ślad w `StatementImport` (historia importów).

**Internal Transfers**: Category type `"transfer"` + contractor name matching `"Moje konto: {account_name}"` wskazuje konto docelowe. Druga noga bierze się z jednego z dwóch źródeł, nigdy z obu naraz (`_handle_internal_transfer`): jeśli konto docelowe dostaje własne wyciągi — przyjdzie z importu i zostanie sparowana (okno dat ±4 dni); jeśli nie dostaje (np. cel oszczędnościowy) — powstaje lustro. Wynika stąd reguła dla parserów wyciągów: **żaden parser nie może wyrzucać strony wpływu** przelewu między kontami z tego samego pliku — bez niej noga wypływu zostaje sierotą na zawsze (#164).

Konto, które dostało lustra, a potem zaczyna dostawać wyciągi: prawdziwa noga z wyciągu **zastępuje lustro** zamiast stanąć obok niego (#217, `_legs_paired_with_mirror`) — ta sama kwota, okno ±4 dni, ta sama waluta, i wyłącznie `origin='mirror'`. Transakcja z `origin='unknown'` (dane sprzed kolumny) mogła przyjść z wyciągu, więc nie jest kasowana automatycznie — taki duplikat poprawia się ręcznie. Poczekalnia pokazuje taki wiersz jako `booked`.

Kontrahent `Moje konto: X` jest **jeden na konto** i niesie `linked_account_id` — po nim szuka parowanie. `create_contractor` dla takiej nazwy zwraca istniejącego zamiast zakładać drugiego (#215); przelewy na duplikacie bez powiązania nie sparowałyby się nigdy. **Nazwa idzie za nazwą konta**: `update_account` przemianowuje kontrahentów powiązanych z tym kontem, których nazwa to dokładnie „Moje konto: <stara nazwa>” (`przemianuj_kontrahentow_konta`, w tej samej transakcji co konto) — nazwy ustawione inaczej zostają. Nie robi przy tym dwóch aktywnych kontrahentów o jednej nazwie (pole kontrahenta wybiera po nazwie, więc przelew mógłby trafić na tego bez powiązania): gdy inny aktywny kontrahent użytkownika ma już nową nazwę albo nie mieści się ona w 100 znakach kolumny, kontrahent konta zostaje przy starej nazwie, a zmiana nazwy konta przechodzi (w logu sam identyfikator, A10); wyłączonych kolizja nie dotyczy. Gdy kontrahentów konta jest kilku (dane sprzed przemianowywania), wybiera się ich zawsze tak samo — `kontrahent_konta()` w `contractor_service.py`: aktywny przed wyłączonym, potem najniższe id; nie pisz własnego `.first()` po `linked_account_id`. Dane sprzed tej zmiany wyrównuje `flask fix-transfer-contractors` (ta sama reguła kolizji; kontrahenta bez powiązania albo z nazwą spoza wzorca „Moje konto: …” nie rusza).

Podgląd poczekalni pokazuje obie nogi tak, jak je zobaczy księgowanie (#169): **kierunek strzałki bierze się ze znaku kwoty**, nie z tego, czyj to wiersz (inaczej noga wpływu czyta się jak przelew powrotny), a `transfer_pair` mówi, skąd weźmie się druga strona — `staging` / `booked` / `mirror` / `missing`. Te cztery wartości to gałęzie decyzyjne `handle_internal_transfer`: `_pair_staging_transfer_legs` musi zostać z nimi zgodne, bo `missing` (jedyny stan z ostrzeżeniem) znaczy „saldo konta po drugiej stronie nie drgnie, dopóki jego noga nie zostanie zaimportowana". Parowanie jest 1:1 — sparowana noga zostaje zużyta. Konto po drugiej stronie podaje serwer w `transfer_account_id` (`_resolve_destination_account`: najpierw powiązanie `linked_account_id`, potem nazwa) — front nie odgaduje go po nazwie kontrahenta „Moje konto: X”, bo po zmianie nazwy konta ta bywa nieaktualna, a wyłączony kontrahent w ogóle nie trafia do `/api/init`; wybór użytkownika (`_dest_account_id`) ma pierwszeństwo, a „To nie przelew” zdejmuje wskazanie serwera. Drugiej nogi `handle_internal_transfer` szuka wśród WSZYSTKICH kontrahentów powiązanych z kontem (po zmianie nazwy konta bywa ich dwóch: stary wyłączony i aktualny).

Przy stanie `staging` serwer podaje też `transfer_pair_id` (nogi wskazują nawzajem) i front pokazuje parę jako **jeden wiersz** z „Zatwierdź obie” (dwa zatwierdzenia po kolei; „Rozdziel” pokazuje nogi osobno). Podział poczekalni robią czyste funkcje z `03_staging.js` (`podzielPoczekalnie`, `statusPozycji`, `opisDrugiejStrony` — testy w `tests/js/import_poczekalnia.test.js`): przelewy w osobnej sekcji, wydatki i przychody pogrupowane po kontach. „Zatwierdź gotowe” **pomija możliwe duplikaty**, dopóki użytkownik ich nie rozstrzygnie (podgląd z historią konta z okna ±4 dni — `DUPLIKAT_OKNO_DNI` musi zgadzać się z `_DUPLICATE_MATCH_WINDOW_DAYS`); lustro na koncie nogi przelewu nie jest duplikatem, bo zatwierdzenie je zastąpi. „To nie przelew” czyści kategorię **i kontrahenta** „Moje konto: X” — tylko w przeglądarce, do zatwierdzenia.

**Konta walutowe** (`exchange_rate_service.py`, model `ExchangeRate`): `Account.currency` to waluta salda; kursy służą **wyłącznie do wyceny** — nic nie jest przewalutowywane. Kursy średnie NBP (cała tabela A, wspólne dla wszystkich użytkowników) pobiera tylko `flask fetch-rates` z timera (`deploy/systemd/budget-rates.*`); żądania HTTP czytają je z bazy, więc awaria NBP nie blokuje aplikacji. `/api/init` wysyła `currencies` (najnowsza tabela — zasila też listę walut w formularzu konta) i `monthly_rates` (kurs na koniec miesiąca, tylko dla walut kont użytkownika). Front: `kursPLN()` / `sumaSaldPLN()` w `04_helpers.js`; wykres Majątku narasta osobno w każdej walucie i wycenia saldo po kursie z końca danego miesiąca. Brak kursu = konto wypada z sumy **jawnie** (notka pod Net Worth), nigdy jako zero. Waluta konta musi być w najnowszej tabeli (wycofane, np. ATS, odpadają). Raporty, Budżet i Podsumowanie miesiąca nadal sumują kwoty bez przeliczania — świadomie poza zakresem; Wnioski i wykres kategorii na Dashboardzie liczą w PLN (`kwotaPLN()` w `04_helpers.js`).

Przelew wewnętrzny między kontami w **różnych walutach** nigdy nie dostaje lustra — kwoty nóg różnią się o kurs i spread. Paruje się (`_transfer_legs_match`) tylko przy tym samym dniu, przeciwnym znaku i **identycznym tytule** — to łapie wymianę w Revolucie, a przelew międzybankowy w obcej walucie zostawia niesparowany zamiast tworzyć fałszywą parę. Bez pary druga noga przychodzi z wyciągu albo z uzgodnienia salda, a poczekalnia pokazuje `missing`. Edycja kwoty jednej nogi takiej pary **nie zmienia drugiej** (przy tej samej walucie obie nogi idą razem); data idzie za drugą nogą tylko wtedy, gdy któraś jest lustrem (`origin='mirror'`).

**Soft Deletes**: Categories and contractors use `is_active=False`. Always filter `is_active=True` in queries.

**Kategorie per użytkownik**: `Category.user_token` wskazuje właściciela; `NULL` = kategoria globalna (systemowa, widoczna dla wszystkich, nieusuwalna przez użytkownika). Nie pisz własnych zapytań o kategorię po nazwie — użyj `category_service.find_by_name(user_token, name)` / `list_active(user_token)`, które definiują zakres widoczności (własne + globalne) w jednym miejscu.

**Deleted Transactions**: usuwane twardo, bez archiwum i bez przywracania (#161) — pomyłkę się poprawia, a siatką na katastrofę jest backup bazy. Nie dokładaj soft-delete transakcji bez zmiany polityki prywatności i regulaminu (oba mówią „kasowane od razu i trwale").

**Financial Precision**: Always use `Decimal(str(value))` — never float — for monetary amounts.

**Zmiana salda**: konto, któremu zmieniasz `balance`, wczytuj przez `zablokuj_konto()` (`budget_service.py`; `SELECT … FOR UPDATE` + `populate_existing`) — saldo liczone jest w Pythonie, więc bez blokady równoległe żądania gubią kwoty. Nie zastępuj tego inkrementacją w SQL: `_enforce_account_type_invariants` (before_flush) czyta `balance` jako Decimal. SQLite blokad nie ma — testy sprawdzają tylko, że zapytanie o nią prosi.

**Recurring/Planned**: `RecurringTransaction` (schedule-based) and `PlannedTransaction` (one-off with `execution_date`) **nie księgują się same** — wystąpienie z datą do dziś czeka „Do potwierdzenia” na liście operacji, a licznik na zakładce Transakcje (`do_potwierdzenia` w `/api/init`) liczy je ze wszystkich miesięcy. Użytkownik potwierdza (`POST …/<id>/potwierdz`, opcjonalnie z poprawioną kwotą bez znaku i datą — znak bierze się z harmonogramu) albo pomija (`…/pomin`). `next_run_date` cyklicznej to kursor na najstarszym nierozstrzygniętym wystąpieniu: serwer przyjmuje tylko je (`occurrence_date` musi się zgadzać, wiersz pod `FOR UPDATE`), więc podwójne kliknięcie nie księguje dwa razy; zaplanowana przechodzi `pending` → `processed`/`skipped`. `flask process-scheduled` tylko wyłącza harmonogramy po dacie końca. Pierwszy termin cyklicznej to pierwszy wybrany dzień od `start_date` (`_calculate_first_occurrence_date`), nie sama data startu — formularz podaje start = dziś i osobno dzień miesiąca. Potwierdzenie przyjmuje kategorię usuniętą po założeniu harmonogramu (`find_owned(..., include_inactive=True)`), a archiwizacja konta wyłącza jego cykliczne i kasuje oczekujące zaplanowane — na zamkniętym koncie nie dałoby się ich potwierdzić.

**Uzgadnianie salda**: saldo odniesienia to stan na koniec wybranego dnia, także dzisiejszego — `reconcile_account_balance` odejmuje operacje z późniejszą datą (np. czynsz wpisany z datą za tydzień). Okno uzgadniania liczy to samo w `saldoSystemuNaDzien` (`08_accounts.js`); oba miejsca muszą się zgadzać, bo użytkownik potwierdza kwotę, którą zobaczył w oknie.

**Dashboard** (`13_dashboard.js`): zakładka otwierana domyślnie. Dane obliczane po stronie klienta z już załadowanego `transactions` + `accounts` (brak dodatkowego endpointa). **Zawsze cały majątek** — Dashboard nie ma filtra kont, a „Widok konta” go nie zawęża (startuje ustawiony na konto główne, więc inaczej Majątek netto pokazywałby jedno konto). Elementy:
- Majątek netto z porównaniem do końca poprzedniego miesiąca i tego samego miesiąca rok wcześniej (`zmianyMajatku()`; procent tylko od dodatniej bazy, brak punktu = „brak danych”, nie zero).
- Wykres „Majątek w czasie” z przełącznikami `Razem / Wg typu kont` i `6 / 12 mies. / Wszystko`. `computeNetWorthSeries()` liczy raz serię miesięczną; każdy punkt niesie też sumy per typ konta (`typy`) i liczbę kont z transakcją do końca miesiąca (`konta`). Warstwy piętrzy **własna** `ulozWarstwy()` (dodatnie w górę, ujemne w dół), nie `stacked` z Chart.js — wbudowane piętrzenie sprowadza warstwę o saldzie 0 do osi i przecina nią warstwy poniżej.
- „Przychody i wydatki wg kategorii” z wyborem wielu kategorii. `obrotyMiesieczne()` liczy **dokładnie jak widok we Wnioskach** (kategoria rodzica, znak kwoty, bez przelewów i uzgodnień salda, w PLN po kursie z końca miesiąca) — przycisk „Szczegółowy raport” otwiera Wnioski z tym samym miesiącem i kategoriami (`wnPokazOkres()` w `23_wnioski.js`) i liczby muszą się zgadzać; pilnuje tego `tests/js/dashboard_obroty.test.js`.
- „Udział majątku wg typu kont” (`strukturaMajatku()`): udział w aktywach (suma sald dodatnich), zobowiązania z udziałem ujemnym.
- Klik w miesiąc na którymkolwiek wykresie wybiera go dla sekcji udziałów i pokazuje przejścia „Pokaż transakcje” / „Szczegółowy raport”.

`renderDashboardChart()` z tego samego pliku rysuje wykres „Przychody vs Wydatki” w zakładce **Podsumowanie** i — jak reszta tej zakładki — słucha „Widoku konta”.

**Wnioski** (`22_wnioski_reguly.js` + `23_wnioski.js`, styl `wnioski.css`): zakładka obok Podsumowania i Raportów — te dwie znikną w osobnym PR, gdy Wnioski się sprawdzą. Liczy w przeglądarce z globalnego stanu, w PLN po kursie z końca miesiąca, zawsze bez przelewów wewnętrznych i uzgodnień salda; „Widok konta” jest na niej ukryty (konta wybiera się w filtrze widoku). Własny wybór miesiąca (`wnYm`, domyślnie ostatni pełny), niezależny od `viewDate` Transakcji.
- **Reguły** to czyste funkcje w `22_wnioski_reguly.js` (bez DOM i sieci): `wnPrzygotuj()` raz przygotowuje operacje i agregaty, każda reguła `(dane, i) → ciekawostki` jest wpisana w `WN_REGULY`, a `wnWnioskiZa()` zwraca listę od największej wagi. Wspólny format ciekawostki (opis przy `wnCiekawostka`) jest pod przyszłą belkę na telefonie — nowa reguła = test w `tests/js/wnioski_reguly.test.js` + funkcja + wpis w `WN_REGULY`. Progi w `WN_PROGI` to stałe startowe, niesprawdzone jeszcze na prawdziwych danych. Historia liczy się od pierwszej prawdziwej operacji (nie od uzgodnień salda z migracji). Bieżący miesiąc, historia krótsza niż 3 miesiące i miesiąc z luką w imporcie nie dają wniosków; luka to miesiąc bez żadnej operacji albo konto z ≥ 5 operacjami w 2 poprzednich miesiącach, które ma teraz < 40% mediany swoich operacji. Luka wypada z mediany i nie przerywa ciągu stałej opłaty (`wnPoprzednie()`). Wypłaty gotówki nigdy nie są „jednorazowym zdarzeniem”.
- **Widoki**: trzy wbudowane w kodzie (`WN_WBUDOWANE`), do 7 własnych na koncie — model `SavedView`, trasy `POST/PUT/DELETE /api/views` (`views_bp.py`, `saved_view_service.py`), lista `saved_views` w `/api/init`. Konfiguracja to tekst JSON po walidacji `WidokConfigSchema` (nieznany klucz = 400); wskazuje konta, kategorie i kontrahentów po ID, a okres jest względny do wybranego miesiąca. Filtr dnia (`dzien`) nie jest zapisywany. Widoki gości demo kasuje `wipe_user_data()`.
- **Ulubione konta** (`Account.is_favorite`, najwyżej 10 aktywnych, `PUT /api/accounts/<id>/favorite`) to filtr „Tylko ulubione” we Wnioskach — coś innego niż konto główne (`is_default`).
- **Salda kont** liczy `saldaKontMiesiecznie()` z `13_dashboard.js` — to samo źródło co Majątek netto, więc suma sald w widoku równa się Majątkowi z tego miesiąca (konta zamknięte są poza widokiem, więc przy nich suma bywa niższa).
- Nazwy w obu plikach mają przedrostek `wn` (wspólny zasięg globalny); testy widoków (`tests/js/wnioski_widok.test.js`) ładują prawdziwy fragment `base.html` (`htmlWnioskow()` z `helpers.js`), więc atrapa DOM nie może się rozjechać z szablonem.

**Raporty**: osobna zakładka (`16_reports.js`, `renderReports()`), również licząca po stronie klienta z globalnego stanu. Ma własne wykresy Chart.js (`rptBarChart`, `rptLineChart`), presety zakresu dat, sortowanie tabeli i domyślnie **wyklucza przelewy wewnętrzne** (checkbox `#rpt-exclude-transfers`) — bez tego transfery podwajałyby obroty. Tabela ograniczona do `RPT_TABLE_MAX` wierszy.

**Budżet** (`20_budget.js`, `budget_plan_service.py`, `budget_bp.py`): plan kwoty per kategoria na miesiąc, zestawiony z wykonaniem. Jedyna zakładka, która **nie liczy niczego w przeglądarce** — front tylko renderuje to, co przyszło z `GET /api/budgets/<rok>/<miesiac>`. Powód: budżet jest świadomy podziałów transakcji i rezerwacji z harmonogramu, a globalny stan frontu nie zawiera ani jednego, ani drugiego.

Trzy rzeczy, które odróżniają go od Raportów i o które łatwo się potknąć:

1. **Podziały.** Raporty liczą po kategorii rodzica; Budżet po kategoriach podziałów. W bazie kwoty podziałów są **dodatnie**, a transakcja ma znak — podział dziedziczy znak rodzica, inaczej wydatek policzyłby się jako przychód. Reszta nieopisana podziałami (`abs(rodzic) − suma podziałów`) zostaje na kategorii rodzica; niezmiennik „suma po kategoriach == suma transakcji" ma własny test, bo bez niego kwoty giną po cichu przy podziale niepełnym. **Rozjazd z Raportami jest świadomy** — dla transakcji rozbitych oba widoki pokażą różne liczby per kategoria.
2. **Wykonane ≠ zarezerwowane.** Cykliczne i zaplanowane zajmują budżet, dopóki nie zostaną potwierdzone — przyszłe i te „do potwierdzenia”. Projekcja startuje od kursora `next_run_date`, więc potwierdzone wystąpienie (ma już transakcję) się w niej nie powtarza, a pominięte znika.
3. **Kategorie `transfer` nie podlegają planowaniu** — przelew między własnymi kontami nie jest ani przychodem, ani wydatkiem. `ustaw_plan` odrzuca je razem z kategoriami technicznymi.

Plan wydatków wolno ustawić ponad plan przychodów — aplikacja pokazuje ujemny bilans banerem, ale nie blokuje zapisu. Sugestia kwoty opiera się na **medianie** miesięcznych sum (wydatki domowe są skośne — jedna naprawa auta zawyża średnią do kwoty, której nikt nie ustawi) i **milczy poniżej 3 miesięcy historii danej kategorii**; od 12 miesięcy dokłada osobno „rok temu w tym miesiącu". Sugestie jadą w odpowiedzi `GET /api/budgets` — liczą się jednym przebiegiem po historii, więc osobna trasa nic by nie dała.

**Edycja zbiorcza** (`19_bulk_edit.js`, trasy `POST /api/transactions/bulk/category` i `/bulk/delete`): checkboxy w tabeli operacji + pasek akcji. Zaznaczenie żyje w `selectedTxIds` i jest **kasowane przy każdym `renderTransactions()`** — operacja ma dotyczyć tego, co widać, a nie wierszy z innego miesiąca. Obie trasy przyjmują listę ID (limit 500, `BulkTransactionSchema`) i domykają się jednym commitem: obcy albo nieistniejący ID unieważnia **całe** żądanie, nie tylko siebie (`_wlasne_transakcje()` w `transaction_service.py`) — inaczej liczba przetworzonych wierszy zdradzałaby, które ID istnieją u kogoś innego.

Dwie zasady wynikające z przelewów wewnętrznych: usunięcie zabiera **obie nogi** (jak przy usuwaniu pojedynczym — inaczej Net Worth się rozjeżdża; front ostrzega o nogach spoza zaznaczenia PRZED operacją), a masowa zmiana kategorii przelewy **pomija** i zgłasza ich liczbę — zmiana typu kategorii na inny niż `transfer` zostawiłaby parę powiązaną przez `linked_transaction_id`, która przelewem już nie jest. Pojedyncza edycja nadal na to pozwala; masowa nie, bo tam nikt nie patrzy na konkretny wiersz.

**Szybki wpis transakcji** (`21_szybki_wpis.js`): pole `#tx-desc` przyjmuje całą transakcję jedną linią („Biedronka 85,60 wczoraj”; `@konto`, `>konto` = przelew własny). `rozlozWpis()` rozkłada tekst, a wynik trafia do zwykłych pól formularza poniżej — te same `id` i ten sam zapis w `11_transactions.js`. Ręczna zmiana pola (zdarzenie `isTrusted`) wygrywa z rozpoznaniem. Tytuł transakcji = tekst nazwy z wpisu, a gdy pusty — kategoria (`tytulWpisu()`). Dopasowanie kontrahenta do tekstu robi jedna funkcja `dopasujKontrahenta()` (`10_contractors.js`, bez rozróżniania polskich znaków) — używa jej też `handleAutoFill()` w edycji wiersza i cyklicznych. Na urządzeniu dotykowym przycisk `#tx-fab` przenosi **ten sam** formularz do panelu `#tx-sheet` (bez kopii `id`); adres `/login?dodaj=1` otwiera aplikację od razu na wpisie (`home_bp` przenosi tylko ten parametr). Panel ma przyklejoną belkę `#tx-sheet-gora` (Anuluj | tytuł z „i” | „Dodaj” przez `form="transaction-form"`), do której `otworzPanelWpisu()` przenosi podsumowanie i „i”; na Androidzie (klasa `android` na `<html>`, ustawiana w `initPanelWpisu()`) ten sam HTML dostaje układ Material: ✕ i wypełnione „Dodaj”. Po „Dodaj” panel zostaje otwarty, a data i konto zostają na kolejny wpis — do zamknięcia panelu albo odświeżenia strony.

**Paragony (alfa, #70)** (`25_paragon.js`, `receipt_service.py`, `receipts_bp.py`): „Dodaj paragon (alfa)” w formularzu transakcji. OCR działa **w przeglądarce** (Tesseract.js z `app/static/vendor/tesseract-7.0.0/`, ładowany dopiero po kliknięciu) — zdjęcie ani tekst z OCR nie trafiają na serwer. Przed OCR `przygotujZdjecie()` wycina sam paragon (`ramkaParagonu()`), wyrównuje oświetlenie i robi obraz czarno-biały; gdy suma pozycji nie zgadza się z sumą paragonu (`paragonZgodny()`), drugi odczyt idzie z innym progiem (`PARAGON_PROGI`) i wygrywa lepszy. `rozbierzParagon()` wyciąga pozycje (między „PARAGON FISKALNY” a „SPRZEDAŻ/SUMA”; kod produktu przed nazwą jest ucinany, ilość i cena mogą stać w następnej linii), sumę (`SUMA PLN` sprawdzana z liniami płatności — `sumaParagonu()`) i datę; linie z NIP-em, kartą czy numerem klienta nigdy nie stają się nazwą pozycji. Przycisk „paragon” stoi w rzędzie skrótów `#tx-quick-tokens` (na komputerze rząd pokazuje tylko jego). Użytkownik poprawia pozycje (jeden wiersz na pozycję) i wybiera kategorie z listy od dołu (`#paragon-wybor`, z dodaniem nowej kategorii); pozycja bez wyboru idzie na kategorię całej transakcji. `podzialyZParagonu()` skleja pozycje jednej kategorii w jeden zwykły `TransactionSplit` (tryb „Zostaw kategorię sklepu” = bez podziałów). Przełącznik na koncie: `User.receipts_alpha_at` (moment zgody, NULL = wyłączone), `PUT /api/receipts/alpha`, flaga `receipts_alpha` w `/api/init`; demo dostaje 403.

Pamięć kategorii pozycji (model `ReceiptItemCategory`, `GET`/`PUT /api/receipts/categories`): para „klucz pozycji → kategoria” jak kategoria domyślna kontrahenta, bez rozróżniania sklepu. Klucz to nazwa małymi literami z pojedynczymi spacjami — `klucz_pozycji()` w serwisie i `kluczPozycji()` w JS muszą liczyć to samo. Zapis po udanym zapisie transakcji, tylko dla pozycji wybranych z zaznaczonym „zapamiętaj” (wybór „jak cała transakcja” = zapomnij); obca kategoria unieważnia całe żądanie. Pamięć i próbki wymagają włączonej alfy, więc demo ich nie dostaje.

**Próbki do nauki** (`POST`/`DELETE /api/receipts/samples`): jedyna droga zdjęcia na serwer — osobne kliknięcie z podglądem. Przeglądarka zamalowuje linie wrażliwe i wszystko pod linią z sumą (`zamalowanieProbki()`; bez sumy próbki nie ma). Pliki JPEG + JSON leżą w `RECEIPT_SAMPLES_DIR/<user_token>/` (poza bazą i jej kopiami); po 30 dniach kasuje je `flask receipt-samples-purge` (timer `deploy/systemd/budget-receipt-samples.*`), odczyt `flask receipt-samples-list`. Serwer przyjmuje próbki dopiero od `PROBKI_OD` — dnia wejścia w życie zmiany polityki prywatności (`ZMIANY_DOKUMENTOW`, pilnuje test).

**Oznaczanie paragonów** (narzędzie do nauki odczytu): włączane raz adresem `/?oznaczanie=1` (flaga w `localStorage`), w wyniku odczytu pojawia się „Oznacz elementy do nauki odczytu…”. Na zamalowanym zdjęciu (to samo co próbka) użytkownik rysuje ramki Sklep/Data/Pozycja/Suma i poprawia wartości; „Pobierz plik” zapisuje JSON (zdjęcie, tekst OCR, linie ze słowami i położeniem, oznaczenia) **na urządzeniu — nic nie idzie na serwer**, więc polityka prywatności tego nie obejmuje. `npm run zmierz-paragony -- <folder>` (`narzedzia/zmierz-paragony.mjs`) puszcza `rozbierzParagon()` na zapisanym tekście i porównuje z oznaczeniami (`ocenOdczyt()`): mierzy reguły rozbioru, nie obróbkę zdjęcia. Plików z prawdziwych paragonów nie commituj do publicznego repo.

**Słownik kontrahentów** (`10_contractors.js`): lista ma wyszukiwarkę (`filtrujKontrahentow()` w `04_helpers.js` — nazwa, reguły, kategoria; bez rozróżniania polskich znaków), kategorię domyślną zmienianą w wierszu oraz przycisk „Pokaż we Wnioskach” (`wnPokazKontrahenta()` w `23_wnioski.js`: ostatnie 12 miesięcy + tabela operacji; kontrahent bez operacji we Wnioskach, np. „Moje konto: X”, dostaje komunikat zamiast pustego widoku). Lista kategorii ma analogiczną wyszukiwarkę (`filtrujKategorie()` — nazwa albo typ) i przycisk „Pokaż we Wnioskach” (`wnPokazKategorie()`; kategoria przelewów, techniczna albo bez operacji dostaje komunikat). Kategorii nadal nie da się edytować ani scalać — tylko usunąć niewykorzystane. Zmiana kategorii pyta, czy przepisać też istniejące transakcje — idzie przez `POST /api/transactions/bulk/category` w porcjach po 500, więc przelewy są pomijane jak przy edycji zbiorczej.

**Contractor Combobox**: Pole kontrahenta w formularzu transakcji to combobox (nie `<select>`): `#tx-contractor-input` (text, widoczny) + `#tx-contractor` (hidden, przechowuje ID). Inicjalizacja: `initContractorCombobox()`. Pozostałe miejsca (inline edit w tabeli, staging, formularze cykliczne) nadal używają `<select>`.

**Frontend = globalny stan z `/api/init`**: `home_bp.py` jednym zapytaniem ładuje `transactions`, `categories`, `contractors`, `accounts` do zmiennych globalnych zadeklarowanych w `01_state.js`; cały rendering i przeliczenia dzieją się po stronie klienta (brak osobnych endpointów read). Po mutacji (POST/PUT/DELETE) front woła `fetchInitialData()`, by odświeżyć globalny stan.

Logowanie i rejestracja to modal w `base.html` (`#login-modal`, widoki `#auth-view-login` / `#auth-view-register`) obsługiwany przez `15_init.js`; cała aplikacja to jedno `base.html`. `/` pokazuje gościowi wizytówkę (`landing.html`, zasoby w `static/landing/`), zalogowanemu aplikację; `/login` to ta sama aplikacja z modalem logowania (zalogowanego odsyła na `/`). Wizytówka linkuje do `/login?demo=1` (tylko przy `DEMO_ENABLED`, inaczej do rejestracji) i `/login?rejestracja=1` — parametry obsługuje `99_bootstrap.js`.

Frontend to **26 modułów w `app/static/js/`**, ładowane w kolejności prefiksów liczbowych (`01_state.js` … `25_paragon.js`, `99_bootstrap.js`) — nie ma pliku `main.js`. Kolejność ma znaczenie: `01_state.js` deklaruje stan globalny, `99_bootstrap.js` startuje aplikację. Funkcje pomocnicze ogólnego przeznaczenia (np. `escapeHtml`) należą do `04_helpers.js`, żeby były dostępne dla modułów ładowanych później. Szukaj funkcji `render*()` / `update*()` w module odpowiadającym zakładce.

**Wygląd „Classical"**: `app/static/classical.css` to warstwa **nadpisująca**, ładowana w `base.html` po `style.css` — zmienia typografię, kolory i promienie we wszystkich zakładkach naraz. Nie edytuj jej razem ze `style.css`: przy zmianach wyglądu ustal najpierw, która warstwa wygrywa. Wycofanie = usunięcie dwóch `<link>` z `<head>`.

**Paleta „Noble”**: stała kolorystyka wykresów i znaczników całej aplikacji, dobrana do warstwy Classical — obiekt `PALETA` w `04_helpers.js` (ochra = akcent, majątek i przychody; stal = wydatki, celowo nie czerwień; osobne kolory dla typów kont). Chart.js nie czyta CSS, więc kolory żyją w JS; nowy kolor dopisuj do `PALETA` zamiast wpisywać wartość w module.

**XSS**: dane użytkownika wstawiane do `innerHTML` MUSZĄ przechodzić przez `escapeHtml()` — tytuł przelewu przychodzącego ustala nadawca, więc to nie jest tylko self-XSS.

**Samouczek** (`17_tour.js`, treść przez `/samouczek`): `TOURS` trzyma kroki pod kluczem zakładki (aktywną czyta `aktywnyTour()` z DOM). `startTour()` **odsiewa kroki wskazujące na elementy niewidoczne w danym momencie** (`krokWidoczny`, po `getClientRects()` — nie `offsetParent`, bo ten jest `null` dla widocznych elementów `position:fixed`). Dzięki temu krok może bezpiecznie celować w element warunkowy: listę poczekalni przed pierwszym importem, zwinięty panel filtrów, kafelek widoczny tylko przy `DEMO_ENABLED`. Zero widocznych kroków = komunikat zamiast pustego samouczka. Instancja driver.js trzymana jest w `aktywnyDriver` i zamykana przed startem nowej — bez tego nieukończony samouczek zostawia własną nakładkę pod dymkiem następnego.

**Zgłoszenia użytkowników**: `feedback_bp.py` + `feedback_service.py` + model `Feedback`. Aplikacja webowa **wyłącznie zapisuje** — jedyna trasa to `POST /api/feedback` (każdy zalogowany, limit 10/godz., **konto demo dostaje 403**, bo demo jest publiczne i inaczej byłby to anonimowy endpoint zapisu). **Nie ma trasy czytającej zgłoszenia**, więc aplikacja nie potrzebuje pojęcia administratora ani ról — odczyt i kasowanie idą przez `flask feedback-list` / `flask feedback-delete`, czyli spod konta z dostępem do serwera. Nie dokładaj podglądu przez HTTP bez przemyślenia tego od nowa: lista pokazuje treści WSZYSTKICH użytkowników (pilnuje tego `test_aplikacja_nie_udostepnia_zgloszen_przez_http`).

Zgłoszenia **nie opuszczają serwera** i formularz **nie przyjmuje plików ani zrzutów** — świadomie, bo opis problemu z aplikacji budżetowej potrafi zawierać cudze dane finansowe, a zrzut ekranu zawiera je zawsze. Front dokleja automatycznie kontekst (otwarta zakładka + wersja aplikacji) i `User-Agent`; zgłoszenie jest powiązane z kontem autora. Zmiana zakresu zbieranych danych wymaga aktualizacji `polityka_prywatnosci.html` i `DOCS_LAST_UPDATED` w `legal_bp.py`.

Treść pisze obca osoba i trafia wprost na terminal, więc obie komendy przepuszczają ją przez `bezpieczny_tekst()` (`cli.py`): wycina znaki sterujące (sekwencje ANSI mogłyby ukryć fragment wyniku) i zastępuje znaki spoza strony kodowej konsoli — bez tego jedno emoji wywala całą komendę na Windowsie.

**Strony informacyjne**: `legal_bp.py` serwuje `/regulamin`, `/polityka-prywatnosci`, `/o-aplikacji` (statyczne szablony dziedziczące po `legal_base.html`) i `/kalkulator-kredytu` (samodzielny szablon z nagłówkiem i stopką wizytówki: `_landing_header.html` / `_landing_footer.html`) — wszystkie BEZ `@login_required` (linkujemy je z modalu rejestracji). Nazwa administratora i adres kontaktowy pochodzą z `config.APP_ADMIN_NAME` / `APP_CONTACT_EMAIL` (nadpisywalne z `.env`), autor z `APP_AUTHOR` — nie wpisuj tych danych na sztywno w szablonach. Kalkulator kredytu (`kalkulator_kredytu.js`, bez prefiksu — nie jest modułem SPA) liczy wyłącznie w przeglądarce, więc jest publiczny bez ryzyka: raty równe/malejące, prowizja, opłaty, RRSO (bisekcja, z planu bez nadpłat), nadpłaty (skrócenie okresu / obniżenie raty) i test wzrostu stóp. Sekcja 04 wizytówki liczy tym samym `harmonogram()` (skrypt ładowany przed `landing.js`) — nie duplikuj wzorów. Odsetki = saldo × stopa / 12 z zaokrągleniem do grosza — tak liczy Pekao; testy vitest odtwarzają raty z prawdziwego harmonogramu kredytu. **Komunikat o zmianie dokumentów**: `ZMIANY_DOKUMENTOW` w `legal_notice_service.py` to dziennik zmian (data publikacji, `od` = wejście w życie, streszczenie po ludzku) i jedyne źródło daty (`DOCS_LAST_UPDATED_DATE` = wpis na górze; `legal_bp.DOCS_LAST_UPDATED` formatuje ją po polsku). Przy każdej istotnej zmianie dokumentów dopisz wpis na górze; regulamin § 8 obiecuje wyprzedzenie co najmniej 7 dni (`od`). Baner (zawsze zwinięty pod „Pokaż, co się zmieniło”) dostaje w `legal_notice.changes` wpisy nowsze niż potwierdzone. `User.legal_docs_ack` trzyma datę potwierdzoną banerem (NULL = nie potwierdzał); `/api/init` zwraca `legal_notice: {show, updated}`, a `POST /api/legal-ack` (jedyna trasa tego blueprintu z `@login_required`) zapisuje potwierdzenie. Nowe konto dostaje bieżącą datę przy rejestracji, konto demo nigdy nie widzi banera (zapis → 403). Moment kliknięcia „Rozumiem” zapisuje `legal_docs_ack_at` (UTC; NULL przy ustawionym `legal_docs_ack` = wersja przyjęta przy rejestracji), a odczyt idzie przez `flask legal-ack-list [--tylko-bez-potwierdzenia]` (jak zgłoszenia — bez trasy HTTP). Podbicie daty pokazuje baner wszystkim — robi się to tylko przy istotnej zmianie treści. Linki żyją w dwóch partialach: `_footer.html` (stopka SPA i stron informacyjnych) oraz `_auth_legal_links.html` (modal logowania/rejestracji).

**Indeksowanie**: `seo_bp.py` serwuje `/robots.txt` i `/sitemap.xml` (adres z `config.SITE_URL`, domyślnie `https://ilemamkasy.pl`). Widok publiczny przekazuje do szablonu słownik `seo` (`path`, `title`, `description`, opcjonalnie `noindex`), a `_seo_meta.html` wypisuje description, canonical i `og:*` — nie dopisuj tych tagów ręcznie w szablonach. `/login` (ten sam ekran co wizytówka, także z `?demo=1`) ma `noindex,follow` i canonical na `/`; dlatego **nie** jest w `Disallow` w robots.txt — robot musi pobrać stronę, żeby zobaczyć noindex. Odpowiedzi `/api/*` dostają `X-Robots-Tag: noindex, nofollow` (`after_request`). `lastmod` w sitemapie to `DOCS_LAST_UPDATED_DATE` i tylko dla stron prawnych; nowa strona publiczna = wpis w `_STRONY` w `seo_bp.py` + `seo` w widoku (pilnuje tego `tests/test_seo.py`). Przekierowania `www`→apex i http→https robi nginx.

**Konto demo**: `app/services/demo_service.py` + `flask seed-demo`. Zwykłe konto użytkownika (`demo`) z wygenerowaną historią 19 miesięcy — sześć kont, przelewy wewnętrzne, harmonogram, kredyt gotówkowy wydany na remont (majątek netto pod kreską, spłacony pół roku temu) i rachunek maklerski od 8 miesięcy (stałe `LOAN_*` i `BROKERAGE_MONTH`). Stan początkowy kont idzie na kategorię systemową „Uzgadnianie salda”, nie jako przychód. Zwiedzający ma **pełne prawa zapisu**; porządek robi dopiero ponowne uruchomienie `seed-demo`, które kasuje stan i buduje go od nowa (idempotentne, pod nocny timer). Dane są deterministyczne (`SEED`), ruchome są tylko daty — liczone wstecz od dnia uruchomienia. Przycisk „Zobacz demo" na ekranie logowania pojawia się wyłącznie przy `DEMO_ENABLED=1`; hasło jest jawne z założenia (trafia do HTML). Do wypróbowania importu służy `GET /api/demo/przykladowy-wyciag.csv` (`import_bp`, też tylko przy `DEMO_ENABLED`) — wyciąg ING generowany w locie z datami względem dziś, żeby nie starzał się razem z resztą; część pozycji pasuje do reguł kontrahentów, DECATHLON celowo nie. `wipe_user_data()` z tego samego modułu obsługuje też `/api/dev/reset` — jedno miejsce kasowania danych użytkownika dla obu ścieżek.

Demo ma też niepustą poczekalnię (`DEMO_STAGING_TRANSFERS`): parę nóg przelewu i jedną nogę bez pary, żeby oba stany plakietki `transfer_pair` były widoczne bez importowania czegokolwiek. Towarzyszący im wpis `StatementImport` powstaje **po** `_generate_history` i **tylko dla konta osobistego** — jest dla aplikacji sygnałem „to konto dostaje własne wyciągi", więc wcześniej albo szerzej wyłączyłby lustra comiesięcznym przelewom z historii i salda by się rozjechały.

**Dev Reset** (tylko dev/test): `app/blueprints/dev_bp.py` → `POST /api/dev/reset` (przycisk „Wyczyść wszystkie dane testowe") kasuje dane WYŁĄCZNIE bieżącego użytkownika i zeruje salda kont; kategorie są globalne, więc ich nie usuwa. Blueprint rejestrowany tylko gdy `app.debug`/`app.testing` lub `ENABLE_DEV_RESET=1`. Operacja destrukcyjna — nie wołać w trakcie zwykłej pracy.

### Testing

Tests use in-memory SQLite by default, defined in `tests/conftest.py` (fixtures: `app`, `client`, `test_user`, `test_user_id`, `test_user_token`, `other_user`, `logged_in_client`, helper `login_as`). Setting env var `TEST_DATABASE_URL` runs the **same suite on PostgreSQL** (CI does this via `.github/workflows/tests.yml` — jobs: SQLite + coverage, PostgreSQL). SQLite behavior differs from PostgreSQL — notably no JSON column support and relaxed constraints.

Drugi workflow, `.github/workflows/jakosc.yml`, dokłada dwie bramki: **ruff** (konfiguracja w `ruff.toml` — świadomie wąski zestaw `E9` + `F`, nie sprzątanie stylu) i **drift migracji** (`flask db check` na PostgreSQL — czerwony, gdy model zmieniono bez wygenerowania migracji). Narzędzia deweloperskie siedzą w `requirements-dev.txt`, nie w `requirements.txt`.

**Testy frontu** (`tests/js/`, vitest + jsdom, `npm test`): Dashboard i Raporty liczą sumy w przeglądarce z globalnego stanu, więc pytest nie dotyka tej ścieżki wcale — te liczby pokrywa wyłącznie vitest. Moduły z `app/static/js` nie są modułami ES (zwykłe skrypty, wspólny zasięg globalny), więc test ich nie importuje: `zaladujModuly()` z `tests/js/helpers.js` czyta plik i wykonuje go w zasięgu globalnym testu, zamieniając przy tym deklaracje z kolumny 0 na przypisania — bez tego `let transactions` z `01_state.js` byłoby niewidoczne dla kodu testu. Testy Raportów budują atrapę DOM; osobny test pilnuje, żeby użyte w niej `id` istniały w `base.html` (inaczej zmiana szablonu przechodziłaby przez zielone testy, psując aplikację).

Test conventions: amounts as `Decimal("...")` (never float; exception: assertions on JSON API responses), API-mutating tests assert both HTTP status **and** DB state, every endpoint with an ID gets an IDOR test in `tests/test_authorization.py`.

TDD workflow: RED (write failing test) → GREEN (minimal implementation) → REFACTOR.

### Adding New Features

1. **Model**: Define in `app/models.py` with SQLAlchemy 2.0 syntax → `flask db migrate` → `flask db upgrade`
2. **Service**: Add to `app/services/your_service.py` following the services contract above
3. **Blueprint**: Add route to existing or new `app/blueprints/` file → register in `app/__init__.py`
4. **Test**: Add `tests/test_feature.py` using conftest fixtures

## Wersjonowanie i lista zmian

Dwie niezależne osie — nie myl ich: **wydanie** (`v1.2.0`, co nowego w produkcie) i **wdrożenie** (tag `deploy/2026-10-07d`, co dokładnie stoi na serwerze). Tagów `deploy/...` wersjonowanie nie dotyka.

- Numeracja SemVer, start `1.0.0`. `feat:` podbija MINOR, `fix:` PATCH, `feat!:` / stopka `BREAKING CHANGE:` MAJOR.
- Wersję i `CHANGELOG.md` prowadzi **release-please** (`.github/workflows/release.yml`): utrzymuje otwarty PR „chore(main): release X.Y.Z”; jego merge tworzy tag `vX.Y.Z` i GitHub Release. **Nie edytuj ręcznie** `version.txt`, `CHANGELOG.md` ani `.release-please-manifest.json`.
- `config.APP_VERSION` czyta `version.txt` — stopka i pole „wersja” w zgłoszeniach pokazują prawdziwy numer.
- Prefiksy commitów to jedyne źródło changelogu: `feat:` / `fix:` / `perf:` trafiają do listy zmian, więc opisuj w nich **efekt dla użytkownika**; wewnętrzne prace idą jako `refactor:` / `docs:` / `test:` / `chore:` (ukryte).
- PR wydania tworzony `GITHUB_TOKEN`-em nie uruchamia CI, a `main` wymaga checków — dlatego workflow używa sekretu `RELEASE_PLEASE_TOKEN` (PAT), jeśli jest ustawiony.

## Za reverse proxy (produkcja)

`TRUST_PROXY=1` opakowuje aplikację w `ProxyFix` (`x_for=1`, `x_proto=1`). Bez tego za nginx-em `request.remote_addr` to zawsze `127.0.0.1`, więc logi logowań i każdy limit per-IP są bezwartościowe. **Nie włączać przy bezpośrednim wystawieniu na świat** — pozwoliłoby podszyć się pod dowolne IP nagłówkiem `X-Forwarded-For`.

Nadużycia logowania i rejestracji ogranicza **kod aplikacji ORAZ fail2ban** — dwie niezależne warstwy:

1. **Flask-Limiter** (`app/__init__.py:30`, dekoratory w `auth_bp.py`): `/api/login` — `10 per minute; 50 per hour`, `/api/register` — `5 per hour`, klucz = adres IP. Odpowiedź przy przekroczeniu: `429`. Limity są **punktowe**, `default_limits` jest puste. Licznik trzymany jest w pamięci procesu (`storage_uri="memory://"`), więc przy gunicornie z N workerami realny limit to N-krotność ustawionego; przy większym ruchu `storage_uri` na Redisa. Działa sensownie tylko przy `TRUST_PROXY=1` — bez tego wszyscy dzielą jeden licznik dla `127.0.0.1`.
2. **fail2ban** (serwer i tak go używa dla SSH): pliki w `deploy/fail2ban/`, filtr dopasowuje wpisy `Nieudana próba logowania` z `logs/app.log`. Zmiana formatu tego logu w `auth_bp.py` psuje filtr — trzeba wtedy zaktualizować `deploy/fail2ban/budget-auth.conf`.

Rejestracja pod `POST /api/register` jest **publiczna** — bez zaproszeń i bez CAPTCHY, limit per-IP to jedyna bariera. Testy: `tests/test_rate_limiting.py`, `tests/test_onboarding.py`.

**CSRF nie jest włączony** (brak `CSRFProtect`). Zapisano tu świadomie, żeby nie sprawdzać tego za każdym razem od nowa.

`MAX_CONTENT_LENGTH` = 10 MB (drugą warstwą jest `client_max_body_size` w nginx).

## Praca na produkcji przez SSH

Produkcja (`ilemamkasy.pl`, kod w `/opt/budget`) jest dostępna z sesji Claude przez SSH. Nazwa hosta, klucz i szczegóły dostępu żyją **wyłącznie lokalnie** (ustawienia i pamięć Claude) — repo jest publiczne. Na serwerze `sudo` działa bez hasła, więc **jedynym bezpiecznikiem są poniższe zasady** — serwer niczego nie odmówi.

- **Odczyt bez pytania**: status usług, logi, `git log`, `flask db current`, `SELECT`.
- **Każda zmiana dopiero po zgodzie w czacie, na konkretną operację** (zgoda nie przechodzi na następne): deploy, restart/stop usług, migracje, `flask seed-demo` / `reset-password` / `feedback-delete`, `pip`, zapis do bazy, edycja plików i konfiguracji (nginx, systemd, fail2ban, ufw, sshd).
- **Kod tylko przez GitHub**: `git pull --ff-only` z `main`, nigdy edycja plików aplikacji na serwerze — inaczej produkcja rozjeżdża się z repo i z tym, co sprawdziło CI. Wyjątek: pliki, których w repo nie ma z założenia (`.env`, sekrety w `/etc`).
- **Przed migracją albo operacją na danych** — świeży backup bazy; po deployu tag `deploy/RRRR-MM-DD` dopiero po sprawdzeniu, że serwer stoi na danym commicie.
- **Sekrety nie trafiają do rozmowy**: nie wyświetlaj `.env`, haseł z `/etc` ani hasła szyfrowania kopii.
- **Dane użytkowników**: baza produkcyjna to prawdziwe finanse wielu osób — zapytania ogranicz do tego, czego wymaga zadanie, i nie kopiuj ich treści poza serwer.
- **Zakazane bez wyraźnego polecenia użytkownika**: `flask db downgrade`, `DROP`/`TRUNCATE`, kasowanie kopii zapasowych, `ENABLE_DEV_RESET`, zmiana `git` na serwerze inna niż fast-forward.

## Kopie zapasowe

`deploy/backup/` — skrypty i jednostki systemd. Kopia powstaje codziennie o 02:00 UTC
(`budget-backup.timer`), jest szyfrowana AES-256 i **weryfikowana zaraz po utworzeniu**
(`pg_restore --list` na odszyfrowanym pliku) — bez tego uszkodzona kopia wychodzi na jaw
dopiero przy awarii. Rotacja zostawia `BACKUP_KEEP` najnowszych plików.

Odtworzenie: `budget-restore.sh <plik> <nowa_baza>`. Skrypt **odmawia nadpisania
istniejącej bazy** — literówka w nazwie nie skasuje produkcji. Pełna instrukcja wraz
z kwartalnym ćwiczeniem odtworzenia: `deploy/backup/README.md`.

Hasło szyfrowania (`BACKUP_PASSPHRASE_FILE`) musi istnieć także poza serwerem — bez niego
żadnej kopii nie da się odczytać.

## Logging & Diagnostyka

Konfiguracja w `app/logging_config.py` (`configure_logging()`, wołane raz w `create_app()`). **Główny kanał diagnostyki — sprawdzaj go zamiast zgadywać.**

- **Plik**: `logs/app.log` (gitignored). `WatchedFileHandler` — rotację robi logrotate (`deploy/logrotate/budget`: co tydzień, 8 kopii, gzip), bo `RotatingFileHandler` w kilku workerach gunicorna rotował naraz i gubił historię. Lokalnie plik nie rotuje. W testach (`app.testing`) pliku nie podpinamy wcale — pytest nie pisze do `app.log`. Plik bywa duży — czytaj przez `tail`/`offset`, nie w całości.
- **Format**: `%(asctime)s %(levelname)s [%(name)s] %(message)s`. Nazwa loggera = ścieżka modułu (np. `app.services.budget_service`).
- **Poziom**: sterowany `LOG_LEVEL` z `.env` (domyślnie `INFO`; `DEBUG` dla szczegółów). Root logger zostaje na `WARNING`, żeby biblioteki (SQLAlchemy itp.) nie zaśmiecały pliku.
- **Logi HTTP**: hooki `before_request`/`after_request` w `app/__init__.py` logują każde żądanie jako `METHOD path -> status (czas ms) user=...`. Globalny `@app.errorhandler(Exception)` zapisuje pełny traceback i zwraca 500. `werkzeug` wyciszony do `WARNING` (bez zdublowanych, kolorowanych ANSI wpisów).
- **Kto zaglądał**: log aplikacji nie ma IP przy zwykłych żądaniach — ruch gości czyta się z logu nginx. `deploy/analityka/goscie.py` (sam stdlib, wejście na stdin) wypisuje prawdopodobne wizyty ludzi; reguła i jej ograniczenia w docstringu, znaczenie plakietek raportu w `deploy/analityka/README.md`. Nginx trzyma 14 dni. `raport_dobowy.py` w tym samym katalogu wysyłał wizyty z ostatniej doby mailem przez Gmail (`budget-report.timer`) — od listopada 2026 **wyłączony**: polityka prywatności mówi, że logi serwera nie opuszczają serwera, i nie wymienia Gmaila jako odbiorcy IP gości. Ponowne włączenie (albo kopia zapasowa poza serwerem) wymaga najpierw zmiany `polityka_prywatnosci.html` i `DOCS_LAST_UPDATED`.
- **Konwencja w kodzie**: każdy moduł ma `logger = logging.getLogger(__name__)`; serwisy logują `logger.info(...)` na sukces i `logger.error(...)`/`logger.exception(...)` w `except`.
- **Bez danych finansowych (A10)**: do logu trafiają wyłącznie identyfikatory — nigdy kwoty, tytuły, nazwy kont, kategorii i kontrahentów ani surowe pola wyciągu. Polityka prywatności wymienia w logach tylko żądanie, status, czas, użytkownika i IP; pilnuje tego `tests/test_logi_bez_danych_finansowych.py`.

## Important Files

| File                     | Purpose                                                           |
| ------------------------ | ----------------------------------------------------------------- |
| `app/__init__.py`      | App factory, blueprint + CLI registration                         |
| `config.py`            | `Config` (prod) and `TestConfig` classes                      |
| `run.py`               | Entry point                                                       |
| `.env`                 | Secrets — gitignored; contains `DATABASE_URL`, `SECRET_KEY`, `LOG_LEVEL` |
| `.flaskenv`            | Public Flask env (`FLASK_DEBUG=1`)                              |
| `migrations/versions/` | Alembic migration scripts — always review before committing      |
| `ruff.toml`            | Konfiguracja lintera — celowo wąska, patrz Testing                |
| `requirements-dev.txt` | Narzędzia dev/CI (pytest, ruff); nie instalowane na produkcji    |
| `README.md`            | Opis dla ludzi — trzymaj zgodny z tym plikiem                     |
| `docs/`                | `DOCUMENTATION.md` (procesy biznesowe), `PRZEWODNIK_UZYTKOWNIKA.md`, `przelewy-miedzy-kontami.html` (wizualizacja przelewów między kontami — trzymaj zgodną z rozdziałem 4.4 `DOCUMENTATION.md` i z `handle_internal_transfer`) |

**Uruchamianie produkcji**: gunicorn dostaje fabrykę wprost (`"app:create_app()"`). **Nigdy przez `run.py`** — ten plik ustawia `FLASK_DEBUG=1` przy imporcie, a przy `app.debug` rejestruje się `dev_bp` z destrukcyjnym `/api/dev/reset`.

## Kodowanie plików wejściowych

Eksporty z ING i mBanku (CSV, HTML) bywają w UTF-8-sig albo windows-1250 — oba warianty obsługuje `decode_statement_bytes()` (`statement_parsers.py`), wołane w `import_bp.py` dla parserów w trybie `'text'`. Parsery PDF dostają surowe bajty i dekodują je same przez PyMuPDF.
