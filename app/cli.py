import click
import logging
import sys
from flask.cli import with_appcontext
from app.services.recurring_service import process_recurring_transactions

logger = logging.getLogger(__name__)


def bezpieczny_tekst(tekst: str) -> str:
    """Przygotowuje tekst napisany przez użytkownika do wypisania na terminal.

    Dwa zagrożenia, oba wynikają z tego, że treść pisze obca osoba:

    1. Znaki sterujące (sekwencje ANSI) pozwoliłyby pokolorować, przesunąć albo
       ukryć fragment wyniku — wycinamy wszystko poza tabulacją i nową linią.
    2. Konsola Windows bywa w cp1250/cp852 i rzuca UnicodeEncodeError na znaku
       spoza swojej strony kodowej. Jedno emoji w zgłoszeniu wywaliłoby całą
       komendę, więc nieobsługiwane znaki zamieniamy na '?'.

    Używane przez komendy czytające zgłoszenia (feedback-list, feedback-delete).
    """
    czysty = ''.join(c for c in tekst if c in '\n\t' or c >= ' ')
    kodowanie = sys.stdout.encoding or 'utf-8'
    return czysty.encode(kodowanie, errors='replace').decode(kodowanie, errors='replace')

def register_commands(app):
    @app.cli.command('seed')
    @with_appcontext
    def seed_db():
        """Wypełnia bazę danymi startowymi do developmentu."""
        from app import db
        from app.models import User, Account, Category, Contractor, Transaction
        from werkzeug.security import generate_password_hash
        from datetime import date
        from decimal import Decimal

        click.echo("Seeding database...")
        user = db.session.query(User).filter_by(username="default_user").first()
        if user:
            click.echo("Default user already exists. Skipping seed.")
            return

        user = User(username="default_user", email="default@local", password_hash=generate_password_hash("password"))
        db.session.add(user)
        db.session.commit()
        click.echo("Created default_user with password 'password'.")

        # Saldo startowe = 0; transakcje ponizej same je ustala (2000.00 - 150.50 =
        # 1849.50), zamiast zaczynac konto od niezgodnej z historia liczby "z powietrza"
        # — myli przy testowaniu uzgadniania salda.
        account = Account(name="Portfel", bank_name="Gotówka", balance=Decimal('0.00'), user_token=user.token, is_default=True)
        db.session.add(account)

        cat_income = Category(name="Wynagrodzenie", type="income", user_token=user.token)
        cat_expense = Category(name="Spożywcze", type="expense", user_token=user.token)
        reconciliation_cat = Category(name="Uzgadnianie salda", type="system_reconciliation", is_system_category=True)
        db.session.add_all([cat_income, cat_expense, reconciliation_cat])
        db.session.commit()

        cont_employer = Contractor(name="Pracodawca", user_token=user.token, default_category_id=cat_income.id)
        cont_biedronka = Contractor(name="Biedronka", mapping_rules="biedronka, jeronimo", user_token=user.token, default_category_id=cat_expense.id)
        db.session.add_all([cont_employer, cont_biedronka])
        db.session.commit()

        db.session.add_all([
            Transaction(
                date=date.today(), title="Wypłata", amount=Decimal('2000.00'),
                account_id=account.id, category_id=cat_income.id, user_token=user.token,
                contractor_id=cont_employer.id
            ),
            Transaction(
                date=date.today(), title="Zakupy Biedronka", amount=Decimal('-150.50'),
                account_id=account.id, category_id=cat_expense.id, user_token=user.token,
                contractor_id=cont_biedronka.id
            ),
        ])
        account.balance = Decimal('1849.50')
        db.session.commit()
        click.echo("Database seeded successfully.")

    @app.cli.command('reset-password')
    @click.option('--user', 'username', required=True, help='Nazwa użytkownika, któremu zmieniamy hasło.')
    @click.password_option('--password', 'new_password', help='Nowe hasło (bez tej opcji zapyta interaktywnie, bez echa).')
    @with_appcontext
    def reset_password_command(username, new_password):
        """Ustawia nowe hasło użytkownika.

        Jedyna droga odzyskania konta, dopóki aplikacja nie wysyła maili — nie ma
        mechanizmu "zapomniałem hasła" dla użytkownika. Wymaga dostępu do serwera
        (SSH), więc z internetu nie da się tego wywołać.
        """
        from app import db
        from app.models import User
        from werkzeug.security import generate_password_hash

        if len(new_password) < 10:
            click.echo("Hasło musi mieć co najmniej 10 znaków (tak jak przy rejestracji).")
            return

        user = db.session.query(User).filter_by(username=username).first()
        if not user:
            click.echo(f"Nie znaleziono użytkownika '{username}'.")
            return

        user.password_hash = generate_password_hash(new_password)
        db.session.commit()
        logger.info("CLI reset-password: zmieniono hasło użytkownika %s", username)
        click.echo(f"Hasło użytkownika '{username}' zostało zmienione.")

    @app.cli.command('seed-demo')
    @with_appcontext
    def seed_demo_command():
        """Odtwarza konto demo od zera — dane pokazowe dla osób bez konta.

        Idempotentne: kasuje poprzedni stan konta demo (łącznie z tym, co
        namieszali zwiedzający) i buduje historię na nowo. Nadaje się na nocny
        timer. Nazwę i hasło bierze z konfiguracji (DEMO_USERNAME/DEMO_PASSWORD).
        """
        from flask import current_app
        from app.services.demo_service import seed_demo

        summary = seed_demo(
            current_app.config['DEMO_USERNAME'],
            current_app.config['DEMO_PASSWORD'],
        )
        click.echo(
            f"Konto demo '{summary['user']}' odtworzone: "
            f"{summary['accounts']} kont, {summary['categories']} kategorii, "
            f"{summary['contractors']} kontrahentów, {summary['transactions']} transakcji."
        )
        if not current_app.config['DEMO_ENABLED']:
            click.echo("Uwaga: DEMO_ENABLED nie jest ustawione — przycisk demo nie pokaże się na ekranie logowania.")

    @app.cli.command('legal-ack-list')
    @click.option('--tylko-bez-potwierdzenia', is_flag=True,
                  help='Tylko konta, które nie potwierdziły bieżącej wersji dokumentów.')
    @with_appcontext
    def legal_ack_list_command(tylko_bez_potwierdzenia):
        """Wypisuje, kto potwierdził bieżącą wersję regulaminu i polityki (baner „Rozumiem”).

        Pokazuje nazwę użytkownika, wersję (datę publikacji) i moment kliknięcia (UTC);
        „przy rejestracji” = wersja przyjęta przy zakładaniu konta, bez kliknięcia.
        """
        from app.services.legal_notice_service import DOCS_LAST_UPDATED_DATE, lista_potwierdzen

        wiersze = lista_potwierdzen(tylko_bez_potwierdzenia)
        click.echo(f'Bieżąca wersja dokumentów: {DOCS_LAST_UPDATED_DATE.isoformat()}')
        opisy = {'potwierdzil': 'potwierdzono', 'rejestracja': 'przy rejestracji', 'brak': 'BRAK potwierdzenia'}
        for w in wiersze:
            wersja = w['wersja'].isoformat() if w['wersja'] else '-'
            kiedy = f"{w['potwierdzono']:%Y-%m-%d %H:%M} UTC" if w['potwierdzono'] else ''
            click.echo(bezpieczny_tekst(f"{w['username']:<24} wersja {wersja:<10}  {opisy[w['stan']]} {kiedy}".rstrip()))
        liczniki = {s: sum(1 for w in wiersze if w['stan'] == s) for s in opisy}
        click.echo(f"Razem: {len(wiersze)} (potwierdzili: {liczniki['potwierdzil']}, "
                   f"przy rejestracji: {liczniki['rejestracja']}, bez potwierdzenia: {liczniki['brak']})")

    @app.cli.command('feedback-list')
    @click.option('--limit', default=50, show_default=True, help='Ile ostatnich zgłoszeń wypisać.')
    @with_appcontext
    def feedback_list_command(limit):
        """Wypisuje uwagi użytkowników o aplikacji, od najnowszej.

        Jedyna droga odczytu zgłoszeń — aplikacja webowa nie ma trasy, która by
        je pokazywała, więc wymaga to dostępu do serwera.
        """
        from app.services.feedback_service import list_feedback

        zgloszenia = list_feedback(limit=limit)
        if not zgloszenia:
            click.echo('Brak zgłoszeń.')
            return

        # Separator z myślników, nie z ramek unicode — ten sam powód co wyżej.
        kreska = '-' * 72
        for z in zgloszenia:
            click.echo(kreska)
            click.echo(bezpieczny_tekst(f"#{z.id}  {z.created_at:%Y-%m-%d %H:%M} UTC  |  {z.user.username}"))
            if z.context:
                click.echo(bezpieczny_tekst(f"   {z.context}"))
            click.echo('')
            for linia in bezpieczny_tekst(z.content).splitlines() or ['(pusto)']:
                click.echo(f"   {linia}")
            click.echo('')
        click.echo(kreska)
        click.echo(f'Razem: {len(zgloszenia)}')

    @app.cli.command('feedback-delete')
    @click.option('--id', 'ids', type=int, multiple=True, required=True,
                  help='Numer zgłoszenia do usunięcia; można podać wielokrotnie.')
    @click.option('--yes', is_flag=True, default=False, help='Nie pytaj o potwierdzenie.')
    @with_appcontext
    def feedback_delete_command(ids, yes):
        """Usuwa zgłoszenia po numerze — do sprzątania śmieci i już załatwionych uwag.

        Kasowanie jest trwałe — zgłoszenia, tak jak transakcje, nie mają archiwum.
        """
        from app import db
        from app.models import Feedback

        znalezione = db.session.query(Feedback).filter(Feedback.id.in_(ids)).all()
        if not znalezione:
            click.echo('Nie znaleziono zgłoszeń o podanych numerach.')
            return

        for z in znalezione:
            skrot = bezpieczny_tekst(' '.join(z.content.split())[:70])
            click.echo(f"  #{z.id}  {bezpieczny_tekst(z.user.username):16} {skrot}...")

        brakujace = set(ids) - {z.id for z in znalezione}
        if brakujace:
            click.echo(f"Pominięto nieistniejące numery: {', '.join(map(str, sorted(brakujace)))}")

        if not yes and not click.confirm(f'Usunąć trwale {len(znalezione)}?'):
            click.echo('Przerwano, nic nie usunięto.')
            return

        for z in znalezione:
            db.session.delete(z)
        db.session.commit()
        logger.info("CLI feedback-delete: usunieto %d zgloszen", len(znalezione))
        click.echo(f'Usunięto {len(znalezione)}.')

    @app.cli.command('fix-transfer-contractors')
    @click.option('--dry-run', is_flag=True, default=False,
                  help='Tylko pokaż, co zostałoby zmienione — nic nie zapisuj.')
    @click.option('--yes', is_flag=True, default=False, help='Nie pytaj o potwierdzenie.')
    @with_appcontext
    def fix_transfer_contractors_command(dry_run, yes):
        """Ujednolica nazwy kontrahentów „Moje konto: X” z nazwami kont, do których prowadzą.

        Naprawa danych sprzed wersji, w której zmiana nazwy konta przemianowuje też jego
        kontrahenta. Rusza tylko kontrahentów powiązanych z kontem, których nazwa zaczyna się
        od „Moje konto: ” — nazwy ustawione inaczej zostają. Kontrahenta, któremu nowa nazwa
        zrobiłaby duplikat aktywnego, pomija i wypisuje do ręcznego rozstrzygnięcia.
        Można powtarzać: drugi przebieg nic już nie zmienia.
        """
        from app.services.contractor_service import ujednolic_nazwy_kontrahentow_kont

        # Przebieg próbny idzie tym samym kodem co zapis, więc lista poniżej to dokładnie to,
        # co zostanie zmienione.
        zmienione, pominiete = ujednolic_nazwy_kontrahentow_kont(zapisz=False)
        if not zmienione and not pominiete:
            click.echo('Nazwy kontrahentów przelewów są aktualne — nic do zrobienia.')
            return

        # Nazwy kont pisze użytkownik, więc na terminal idą przez bezpieczny_tekst; strzałka
        # z ASCII, bo konsola Windows bywa w cp1250.
        if zmienione:
            click.echo(f'Do przemianowania: {len(zmienione)}')
            for z in zmienione:
                stan = ', wyłączony' if not z['aktywny'] else ''
                click.echo(bezpieczny_tekst(
                    f"  #{z['kontrahent_id']} (konto #{z['konto_id']}{stan}): "
                    f"{z['stara_nazwa']} -> {z['nowa_nazwa']}"))
        if pominiete:
            click.echo(f'Pominięte, do ręcznego rozstrzygnięcia: {len(pominiete)}')
            for p in pominiete:
                click.echo(bezpieczny_tekst(
                    f"  #{p['kontrahent_id']} (konto #{p['konto_id']}): {p['stara_nazwa']} — {p['powod']}"))

        if dry_run:
            click.echo('Tryb próbny — nic nie zapisano.')
            return
        if not zmienione:
            return
        if not yes and not click.confirm(f'Przemianować {len(zmienione)}?'):
            click.echo('Przerwano, nic nie zapisano.')
            return

        zapisane, _ = ujednolic_nazwy_kontrahentow_kont(zapisz=True)
        logger.info("CLI fix-transfer-contractors: przemianowano %d kontrahentów", len(zapisane))
        click.echo(f'Przemianowano {len(zapisane)}.')

    @app.cli.command('receipt-samples-purge')
    @with_appcontext
    def receipt_samples_purge_command():
        """Kasuje próbki paragonów starsze niż 30 dni (pod codzienny timer)."""
        from app.services.receipt_service import usun_stare_probki
        click.echo(f"Usunięto próbek: {usun_stare_probki()}")

    @app.cli.command('receipt-samples-list')
    @with_appcontext
    def receipt_samples_list_command():
        """Wypisuje ścieżki próbek paragonów (zdjęcie; opis obok w pliku .json)."""
        from app.services.receipt_service import lista_probek
        probki = lista_probek()
        for plik in probki:
            click.echo(str(plik))
        click.echo(f"Razem: {len(probki)}")

    @app.cli.command('fetch-rates')
    @with_appcontext
    def fetch_rates_command():
        """Dociąga kursy średnie NBP (tabela A) od ostatniego zapisanego dnia do dziś."""
        from app.services.exchange_rate_service import fetch_rates
        try:
            dodane = fetch_rates()
        except Exception as e:
            click.echo(f"Błąd pobierania kursów NBP: {e}", err=True)
            sys.exit(1)
        click.echo(f"Zapisano {dodane} kursów.")

    @app.cli.command('process-scheduled')
    @with_appcontext
    def process_scheduled_command():
        """
        Nocny porządek harmonogramów. Niczego nie księguje: wystąpienia cyklicznych
        i zaplanowanych czekają na potwierdzenie użytkownika w zakładce Transakcje.
        """
        logger.info("CLI process-scheduled: start")
        try:
            wylaczone = process_recurring_transactions()
            click.echo(f"Wyłączono {wylaczone} zakończonych harmonogramów.")
            logger.info("CLI process-scheduled: zakończono")
        except Exception as e:
            click.echo(f"An error occurred: {e}")
            logger.exception("CLI process-scheduled: błąd krytyczny")
