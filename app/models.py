from sqlalchemy.orm import Mapped, mapped_column, relationship, Session
from sqlalchemy import String, Text, Numeric, Date, ForeignKey, Enum as SQLAlchemyEnum, event, CheckConstraint
from datetime import date
from typing import Optional, List
from app import db
from decimal import Decimal
from datetime import datetime, timezone
from flask_login import UserMixin
import enum
import uuid

class Frequency(enum.Enum):
    DAILY = 'daily'
    WEEKLY = 'weekly'
    MONTHLY = 'monthly'
    YEARLY = 'yearly'

class RecurringTransaction(db.Model):
    __tablename__ = 'recurring_transactions'
    __table_args__ = (
        # interval=0 zapetla process_recurring_transactions (next_run_date sie nie
        # posuwa) — patrz bezpiecznik w recurring_service.process_recurring_transactions.
        # Niezmiennik wymuszony w bazie, nie tylko w schemacie Marshmallow.
        CheckConstraint('interval >= 1', name='ck_recurring_transactions_interval_positive'),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False, index=True)
    account_id: Mapped[int] = mapped_column(ForeignKey('accounts.id'), nullable=False)
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey('categories.id'), nullable=True)
    contractor_id: Mapped[Optional[int]] = mapped_column(ForeignKey('contractors.id'), nullable=True)

    title: Mapped[str] = mapped_column(String(120), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)

    frequency: Mapped[Frequency] = mapped_column(SQLAlchemyEnum(Frequency), nullable=False)
    interval: Mapped[int] = mapped_column(default=1, nullable=False) # Np. co 2 tygodnie (interval=2, frequency=WEEKLY)
    day_of_week: Mapped[Optional[int]] = mapped_column(nullable=True) # 0=Poniedziałek, 6=Niedziela (dla WEEKLY)
    day_of_month: Mapped[Optional[int]] = mapped_column(nullable=True) # 1-31 (dla MONTHLY)

    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    next_run_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    
    is_active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    user: Mapped["User"] = relationship(back_populates="recurring_transactions", foreign_keys=[user_token])
    account: Mapped["Account"] = relationship()
    category: Mapped["Category"] = relationship()
    contractor: Mapped["Contractor"] = relationship()

class PlannedTransaction(db.Model):
    __tablename__ = 'planned_transactions'

    id: Mapped[int] = mapped_column(primary_key=True)
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False, index=True)
    account_id: Mapped[int] = mapped_column(ForeignKey('accounts.id'), nullable=False)
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey('categories.id'), nullable=True)
    contractor_id: Mapped[Optional[int]] = mapped_column(ForeignKey('contractors.id'), nullable=True)

    title: Mapped[str] = mapped_column(String(120), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)

    execution_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), default='pending', nullable=False) # pending, processed, skipped
    
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    user: Mapped["User"] = relationship(back_populates="planned_transactions", foreign_keys=[user_token])
    account: Mapped["Account"] = relationship()
    category: Mapped["Category"] = relationship()
    contractor: Mapped["Contractor"] = relationship()

class User(db.Model, UserMixin):
    __tablename__ = 'users'

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    email: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    token: Mapped[str] = mapped_column(String(36), unique=True, nullable=False, index=True, default=lambda: str(uuid.uuid4()))
    # Wersja dokumentów prawnych (data ich ostatniej zmiany), którą użytkownik potwierdził
    # banerem po zalogowaniu. NULL = jeszcze nie potwierdzał.
    legal_docs_ack: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # Kiedy (UTC) użytkownik kliknął „Rozumiem” - dowód, że potwierdził. NULL przy ustawionym
    # legal_docs_ack = wersja przyjęta przy rejestracji (bez kliknięcia).
    legal_docs_ack_at: Mapped[Optional[datetime]] = mapped_column(nullable=True)
    # Kiedy (UTC) użytkownik włączył paragony w wersji alfa. NULL = wyłączone.
    receipts_alpha_at: Mapped[Optional[datetime]] = mapped_column(nullable=True)

    def get_id(self):
        """Identyfikator w ciasteczku sesji = id + znacznik wersji hasła.

        Dzięki temu zmiana/reset hasła unieważnia istniejące sesje (A9): fragment
        hasha w ciasteczku przestaje pasować, więc load_user odrzuca stare ciasteczko.
        Werkzeug hashuje z solą, więc każda zmiana hasła zmienia końcówkę hasha.
        """
        return f"{self.id}|{self.password_hash[-8:]}"

    # Relacja zwrotna do kont
    accounts: Mapped[list['Account']] = relationship(back_populates="user")
    # Relacja do transakcji cyklicznych
    recurring_transactions: Mapped[List["RecurringTransaction"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    # Relacja do transakcji zaplanowanych
    planned_transactions: Mapped[List["PlannedTransaction"]] = relationship(back_populates="user", cascade="all, delete-orphan")

# Dozwolone typy konta. None = konto bez przypisanego typu (np. gotówka/portfel,
# konto techniczne). ROR/KO/Rach. Maklerski/IKZE mogą mieć dowolne saldo; Kredyt
# musi mieć saldo <= 0 (zobowiązanie) — patrz ACCOUNT_TYPE_KREDYT i walidacja w budget_service.
ACCOUNT_TYPES = ('ROR', 'KO', 'Kredyt', 'Rach. Maklerski', 'IKZE')
ACCOUNT_TYPE_KREDYT = 'Kredyt'


class Account(db.Model):
    __tablename__ = 'accounts'

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False) # np. "ING Konto Direct", "Portfel"
    bank_name: Mapped[str] = mapped_column(String(50)) # np. "ING", "Manual"
    account_number: Mapped[Optional[str]] = mapped_column(String(50)) # Numer rachunku docelowego
    balance: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal('0.00'))
    currency: Mapped[str] = mapped_column(String(3), default='PLN')
    # Typ konta (jeden z ACCOUNT_TYPES) lub None. Steruje walidacją salda (Kredyt <= 0)
    # i prezentacją; nie wpływa na dopasowanie kont przy imporcie (to idzie po NRB).
    account_type: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    owner: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    co_owner: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    
    # Miękkie usuwanie ze słownika
    is_active: Mapped[bool] = mapped_column(default=True, server_default='true', nullable=False)
    is_default: Mapped[bool] = mapped_column(default=False, server_default='false', nullable=False)
    # Ulubione konto — filtr „Tylko ulubione” w zakładce Wnioski. Coś innego niż konto
    # główne (is_default): to należy do formularzy. Limit pilnuje account_service.
    is_favorite: Mapped[bool] = mapped_column(default=False, server_default='false', nullable=False)
    # Kolejność wyświetlania w UI (ustawiana ręcznie przez użytkownika) — nie ma wpływu na logikę aplikacji.
    sort_order: Mapped[int] = mapped_column(default=0, server_default='0', nullable=False)
    # Data dodania konta do słownika — istotna dla raportowania i rozstrzygania kolejności
    # (np. przy duplikatach nazw). Dla kont istniejących przed migracją ustawiona na czas
    # migracji (brak historycznej daty utworzenia).
    created_at: Mapped[datetime] = mapped_column(
        default=lambda: datetime.now(timezone.utc), server_default=db.func.now(), nullable=False
    )
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False)

    # Relacja do użytkownika
    user: Mapped['User'] = relationship(back_populates="accounts", foreign_keys=[user_token])

class Category(db.Model):
    __tablename__ = 'categories'
    
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    type: Mapped[str] = mapped_column(String(50)) # np. "expense", "income", "transfer", "system_reconciliation"
    # NOWE POLE: Miękkie usuwanie
    is_active: Mapped[bool] = mapped_column(default=True, server_default='true', nullable=False)
    is_system_category: Mapped[bool] = mapped_column(default=False, server_default='false', nullable=False)
    # Właściciel kategorii. NULL = kategoria globalna (systemowa, wspólna dla wszystkich):
    # widoczna dla każdego, ale nieusuwalna przez użytkownika. Wcześniej WSZYSTKIE
    # kategorie były globalne, więc dowolny użytkownik mógł dezaktywować cudzą.
    user_token: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey('users.token'), nullable=True, index=True
    )

class Contractor(db.Model):
    __tablename__ = 'contractors'
    
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False) # Znormalizowana nazwa, np. "Biedronka"
    mapping_rules: Mapped[Optional[str]] = mapped_column(String(500)) # np. "biedronka, jeronimo martins"
    
    default_category_id: Mapped[Optional[int]] = mapped_column(ForeignKey('categories.id'))
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False)
    # NOWE POLE: Miękkie usuwanie
    is_active: Mapped[bool] = mapped_column(default=True, server_default='true', nullable=False)
    # Dla kontrahentów typu "Moje konto: {nazwa}" — twarde powiązanie z kontem docelowym.
    # Dzięki temu przelewy wewnętrzne są odporne na zmianę nazwy konta i duplikaty nazw.
    linked_account_id: Mapped[Optional[int]] = mapped_column(ForeignKey('accounts.id'), nullable=True)

class TransactionSplit(db.Model):
    __tablename__ = 'transaction_splits'
    
    id: Mapped[int] = mapped_column(primary_key=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    desc: Mapped[str] = mapped_column(String(255), nullable=True)
    
    transaction_id: Mapped[int] = mapped_column(ForeignKey('transactions.id', ondelete='CASCADE'), nullable=False)
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey('categories.id'))
    
    category = relationship('Category')

class Transaction(db.Model):
    __tablename__ = 'transactions'
    
    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    contractor: Mapped[Optional[str]] = mapped_column(String(255)) # Surowy tekst nadawcy z banku
    
    # Relacje
    account_id: Mapped[int] = mapped_column(ForeignKey('accounts.id'), nullable=False, index=True)
    contractor_id: Mapped[Optional[int]] = mapped_column(ForeignKey('contractors.id')) # Powiązanie ze słownikiem
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey('categories.id'))
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False, index=True)
    comment: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Powiązanie dwóch stron przelewu wewnętrznego (samoodwołanie).
    # Zastępuje kruchą heurystykę dopasowania po (konto, kwota, data).
    linked_transaction_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey('transactions.id', ondelete='SET NULL'), nullable=True
    )
    # Ślad pochodzenia — z jakiej definicji harmonogramu powstała transakcja.
    # Umożliwia idempotentne przetwarzanie (brak podwójnego wykonania).
    source_recurring_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey('recurring_transactions.id', ondelete='SET NULL'), nullable=True
    )
    source_planned_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey('planned_transactions.id', ondelete='SET NULL'), nullable=True
    )
    # Pochodzenie transakcji: 'manual' | 'import' | 'recurring' | 'planned' | 'mirror'
    # | 'reconcile' | 'excel' | 'unknown' (dane sprzed wprowadzenia kolumny).
    origin: Mapped[str] = mapped_column(String(20), nullable=False, default='manual', server_default='manual')

    # Właściwości relacyjne (wymagane m.in. dla eager loadingu w zapytaniach)
    account: Mapped['Account'] = relationship()
    contractor_details: Mapped[Optional['Contractor']] = relationship("Contractor", foreign_keys=[contractor_id])
    category: Mapped[Optional['Category']] = relationship()
    user: Mapped['User'] = relationship(foreign_keys=[user_token])

    # Znacznik czasu ostatniej modyfikacji
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), server_default=db.func.now())

    # Relacja do podziałów - selectin sprawi, że zapytanie będzie bardzo wydajne (brak problemu N+1)
    splits = relationship('TransactionSplit', backref='transaction', lazy='selectin', cascade='all, delete-orphan')

class Budget(db.Model):
    """Plan kwoty na kategorie w danym miesiacu (zakladka Budzet)."""
    __tablename__ = 'budgets'
    __table_args__ = (
        # Jeden plan na kategorie w miesiacu. Bez tego podwojny zapis z dwoch kart
        # dalby dwa wiersze, a lista budzetu pokazalaby kategorie dwa razy.
        db.UniqueConstraint('user_token', 'year', 'month', 'category_id',
                            name='uq_budget_user_okres_kategoria'),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    month: Mapped[int] = mapped_column(nullable=False) # 1-12
    year: Mapped[int] = mapped_column(nullable=False)
    
    category_id: Mapped[int] = mapped_column(ForeignKey('categories.id'), nullable=False)
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False)

class TransactionStaging(db.Model):
    """Tabela tymczasowa (staging) na dane z importu plików CSV przed ich zatwierdzeniem."""
    __tablename__ = 'transaction_staging'
    
    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    contractor: Mapped[Optional[str]] = mapped_column(String(255)) # Surowy tekst z banku
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), server_default=db.func.now())
    
    # Kolumny proponowane przez algorytm analizy przy imporcie
    proposed_category_id: Mapped[Optional[int]] = mapped_column(ForeignKey('categories.id'))
    proposed_contractor_id: Mapped[Optional[int]] = mapped_column(ForeignKey('contractors.id'))
    
    status: Mapped[str] = mapped_column(String(20), default='pending') # np. 'pending', 'approved', 'rejected'
    account_id: Mapped[Optional[int]] = mapped_column(ForeignKey('accounts.id'))
    user_token: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey('users.token'))
    suggested_contractor_name: Mapped[Optional[str]] = mapped_column(String(255))
    # Numer rachunku kontrahenta z wyciągu (surowy, nieznormalizowany) — potrzebny,
    # by reanalyze_all_staging mogło ponownie rozpoznać przelew wewnętrzny po IBAN,
    # nie tylko przy pierwszym imporcie (patrz analyze_transaction_data, krok 1).
    counterparty_account: Mapped[Optional[str]] = mapped_column(String(50))
    # Kategoria nadana przez bank (Pekao, mBank) — surowa nazwa, bo reanalyze_all_staging
    # musi móc ją ponownie dopasować, gdy użytkownik doda kategorię o tej nazwie.
    bank_category: Mapped[Optional[str]] = mapped_column(String(100))
    # Plik, który wniósł wiersz (StatementImport.batch_id) — po nim „Odrzuć plik".
    # Bez FK: batch_id nie jest unikalny (plik wielokontowy = kilka wpisów historii).
    # NULL = wiersz sprzed kolumny.
    import_batch_id: Mapped[Optional[str]] = mapped_column(String(36), index=True)


class Feedback(db.Model):
    """Uwaga od użytkownika o działaniu aplikacji.

    Zgłoszenie NIE jest danymi finansowymi użytkownika i celowo nie znika przy
    „Wyczyść dane testowe" ani przy odtwarzaniu konta demo — to korespondencja
    z autorem aplikacji, nie zawartość czyjegoś budżetu.

    Treść pisze człowiek i czyta ją osoba z dostępem do serwera przez
    `flask feedback-list` (aplikacja nie ma trasy pokazującej zgłoszenia). Przy
    wypisywaniu na terminal przechodzi przez `bezpieczny_tekst()` z `app/cli.py`,
    który wycina znaki sterujące.
    """
    __tablename__ = 'feedback'

    id: Mapped[int] = mapped_column(primary_key=True)
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False, index=True)

    content: Mapped[str] = mapped_column(Text, nullable=False)

    # Kontekst zbierany automatycznie, żeby nie wypytywać zgłaszającego „a gdzie
    # to było": nazwa otwartej zakładki i wersja aplikacji z chwili wysłania.
    context: Mapped[Optional[str]] = mapped_column(String(120))
    user_agent: Mapped[Optional[str]] = mapped_column(String(255))

    created_at: Mapped[datetime] = mapped_column(
        default=lambda: datetime.now(timezone.utc), server_default=db.func.now(), index=True
    )

    user: Mapped['User'] = relationship(foreign_keys=[user_token])


class StatementImport(db.Model):
    """Ewidencja wgranych wyciągów — jeden wiersz na parę (plik, pokryte konto).

    Pełni dwie role:
    1. audyt — co, kiedy i za jaki okres zostało zaimportowane,
    2. sygnał pokrycia — czy dane konto w ogóle dostaje własne wyciągi. To drugie
       jest fundamentem modelu transferów: dla konta z własnymi wyciągami druga
       noga przelewu przyjdzie realnie, więc lustra generować NIE wolno.

    Plik wielokontowy (ING) tworzy N wierszy o wspólnym batch_id — dzięki temu
    pokrycie da się odpytać zwykłym filtrem po account_id, bez kolumn JSON
    (których SQLite w testach nie obsługuje).
    """
    __tablename__ = 'statement_imports'

    id: Mapped[int] = mapped_column(primary_key=True)
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False, index=True)
    batch_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)

    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    bank: Mapped[str] = mapped_column(String(30), nullable=False)
    file_format: Mapped[str] = mapped_column(String(10), nullable=False)

    account_id: Mapped[Optional[int]] = mapped_column(ForeignKey('accounts.id'), index=True)

    # Zakres wyznaczany z min/max daty zaimportowanych transakcji (nie z deklaracji
    # w nagłówku) — zawsze dostępny i odzwierciedla to, co faktycznie weszło.
    period_start: Mapped[Optional[date]] = mapped_column(Date)
    period_end: Mapped[Optional[date]] = mapped_column(Date)

    transaction_count: Mapped[int] = mapped_column(default=0)
    skipped_count: Mapped[int] = mapped_column(default=0)
    imported_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(timezone.utc), server_default=db.func.now())

    account = relationship("Account")


class SavedView(db.Model):
    """Własny widok zakładki Wnioski: nazwa + konfiguracja filtrów.

    Konfiguracja to tekst JSON (testy na SQLite nie mają kolumn JSON), zapisywany
    wyłącznie po przejściu przez `WidokConfigSchema` — w bazie nie ma pól, których
    schemat nie zna. Okres jest względny do miesiąca wybranego na zakładce, więc
    widok się nie starzeje. Trzy widoki wbudowane żyją w kodzie frontu, nie tutaj.
    """
    __tablename__ = 'saved_views'

    id: Mapped[int] = mapped_column(primary_key=True)
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    config: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        default=lambda: datetime.now(timezone.utc), server_default=db.func.now()
    )


class ReceiptItemCategory(db.Model):
    """Pamięć kategorii pozycji z paragonu (alfa): „MLEKO UHT 1L” → Jedzenie.

    Jak kategoria domyślna kontrahenta, tylko dla nazwy pozycji. `name` to nazwa
    po `klucz_pozycji()` (małe litery, pojedyncze spacje) — ta sama pozycja
    z różnymi odstępami po OCR trafia w jeden wiersz.
    """
    __tablename__ = 'receipt_item_categories'
    __table_args__ = (db.UniqueConstraint('user_token', 'name', name='uq_receipt_item_categories_user_name'),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_token: Mapped[str] = mapped_column(String(36), ForeignKey('users.token'), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    category_id: Mapped[int] = mapped_column(ForeignKey('categories.id'), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        default=lambda: datetime.now(timezone.utc), server_default=db.func.now()
    )


class ExchangeRate(db.Model):
    """Kurs średni NBP (tabela A) — ile PLN za 1 jednostkę waluty w danym dniu.

    Wspólny dla wszystkich użytkowników (bez user_token). Wiersze istnieją tylko
    dla dni, w których NBP opublikował tabelę; kurs na dzień wolny to ostatni
    wcześniejszy. Służy wyłącznie do wyceny sald kont walutowych.
    """
    __tablename__ = 'exchange_rates'
    __table_args__ = (db.UniqueConstraint('currency', 'date', name='uq_exchange_rates_currency_date'),)

    id: Mapped[int] = mapped_column(primary_key=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    currency_name: Mapped[str] = mapped_column(String(100), nullable=False)
    date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    rate: Mapped[Decimal] = mapped_column(Numeric(12, 6), nullable=False)


@event.listens_for(Session, 'before_flush')
def _enforce_account_type_invariants(session, flush_context, instances):
    """Twardy niezmiennik typu konta: Kredyt (zobowiązanie) nie może mieć salda > 0.

    Egzekwowane centralnie przy KAŻDYM flushu, więc łapie wszystkie ścieżki zmiany
    salda (dodanie/edycja/usunięcie transakcji, lustro przelewu wewnętrznego,
    uzgodnienie salda, migracja historii) bez instrumentowania każdej z osobna.
    Dodatnie saldo na koncie Kredyt oznacza błąd danych — świadomie przerywamy flush.
    Saldo == 0 jest dozwolone (moment spłaty — patrz flow spłaty w budget_service).
    """
    for obj in list(session.new) + list(session.dirty):
        if isinstance(obj, Account) and obj.account_type == ACCOUNT_TYPE_KREDYT:
            if obj.balance is not None and Decimal(str(obj.balance)) > 0:
                raise ValueError(
                    f"Konto '{obj.name}' jest typu Kredyt i nie może mieć dodatniego "
                    f"salda (próba ustawienia {obj.balance}). Kredyt to zobowiązanie — saldo musi być <= 0."
                )