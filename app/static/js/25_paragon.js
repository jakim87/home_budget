// --- PARAGON (ALFA) ---
//
// Odczyt paragonu w przeglądarce (Tesseract.js z app/static/vendor). Zdjęcie nie
// opuszcza telefonu: na serwer trafiają tylko pozycje, które użytkownik zatwierdzi
// przy zapisie transakcji — jako podziały (TransactionSplit) per kategoria.
//
// Dwie części: czyste funkcje (rozbierzParagon, podzialyZParagonu — testy w
// tests/js/paragon.test.js) i obsługa panelu #paragon-panel w formularzu transakcji.

const PARAGON_VENDOR = '/static/vendor/tesseract-7.0.0/';

// Kwota z paragonu: „3,49”, „3.49”, po OCR czasem „3 ,49”.
const PARAGON_K = String.raw`-?\d{1,5}\s?[.,]\s?\d{2}`;
// Śmieci, które OCR wstawia między kwoty i przy literze PTU: kropki, myślniki, cudzysłowy, „|”.
const PARAGON_J = String.raw`[\s\-–.:;,'"|_]`;
// „MLEKO 2 x3,49 6,98 C”, „1 szt x 4,99 4,99C”, „0,754 kg x 5,99 4,52 C”, po OCR też „2.x3,49 - 6,98: C”
const RE_PARAGON_ILOSC = new RegExp(String.raw`(?:^|\s)\d+(?:[.,]\d{1,3})?[.,:;]?\s*(?:szt\.?|kg|op\.?|l)?\s*[x×*]\s*${PARAGON_K}${PARAGON_J}+(${PARAGON_K})${PARAGON_J}*[A-G]?\W*$`, 'i');
// „WODA 2,19 A” — sama wartość i litera stawki PTU
const RE_PARAGON_WARTOSC = new RegExp(String.raw`(?:^|\s|['"])(${PARAGON_K})${PARAGON_J}*[A-G]\W*$`);
const RE_PARAGON_RABAT = new RegExp(String.raw`^\W*(?:rabat|upust|obni|promoc)\D*?(${PARAGON_K})${PARAGON_J}*[A-G]?\W*$`, 'i');
// Koniec listy pozycji: podsumowanie stawek PTU i suma.
const RE_PARAGON_KONIEC = /^\W*(sprzeda|suma|ptu|razem|opodatk|sp\.?\s*op)/i;
const RE_PARAGON_SUMA = new RegExp(String.raw`(?:suma|do\s+zap[lł]aty)[\s.:]*(?:pln)?[\s.:]*(${PARAGON_K})`, 'i');
// Linia z numerem karty, klienta albo NIP-em nie może stać się nazwą pozycji —
// nazwy pozycji jako jedyne trafiają na serwer.
const RE_PARAGON_WRAZLIWA = /nip|kart[aye]|klient|\*{3,}|\d{8,}/i;

function paragonKwota(tekst) {
    return Math.round(Number(tekst.replace(/\s/g, '').replace(',', '.')) * 100) / 100;
}

function paragonNazwa(tekst) {
    return tekst.replace(/\s+/g, ' ').replace(/^[^\p{L}\d]+|[\s\-–.:]+$/gu, '').slice(0, 100);
}

/**
 * Tekst z OCR → { pozycje: [{ nazwa, kwota }], suma, data }.
 * Kwoty pozycji są dodatnie, rabat zmniejsza poprzednią pozycję. Nierozpoznane = null.
 */
function rozbierzParagon(tekst) {
    const linie = (tekst || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const start = linie.findIndex(l => /paragon\s+fiskalny/i.test(l));
    const pozycje = [];
    let nazwaZPoprzedniej = '';

    for (const linia of linie.slice(start + 1)) {
        if (RE_PARAGON_KONIEC.test(linia)) break;
        if (RE_PARAGON_WRAZLIWA.test(linia)) continue;

        const rabat = linia.match(RE_PARAGON_RABAT);
        if (rabat) {
            const ostatnia = pozycje[pozycje.length - 1];
            const poRabacie = ostatnia ? Math.round((ostatnia.kwota - Math.abs(paragonKwota(rabat[1]))) * 100) / 100 : -1;
            // Rabat większy niż pozycja to błąd odczytu (OCR czyta „-1,00” jako „61,00”) — pomijamy go.
            if (poRabacie >= 0) ostatnia.kwota = poRabacie;
            continue;
        }

        const m = linia.match(RE_PARAGON_ILOSC) || linia.match(RE_PARAGON_WARTOSC);
        if (!m) {
            nazwaZPoprzedniej = paragonNazwa(linia);  // nazwa, a ilość i cena w następnej linii
            continue;
        }
        const nazwa = paragonNazwa(linia.slice(0, m.index)) || nazwaZPoprzedniej;
        nazwaZPoprzedniej = '';
        const kwota = paragonKwota(m[1]);
        if (nazwa && kwota > 0) pozycje.push({ nazwa, kwota });
    }

    const suma = (tekst || '').match(RE_PARAGON_SUMA);
    const iso = (tekst || '').match(/\b(20\d\d)[-.\/](\d\d)[-.\/](\d\d)\b/);
    const dmy = (tekst || '').match(/\b(\d\d)[-.\/](\d\d)[-.\/](20\d\d)\b/);
    return {
        pozycje,
        suma: suma ? paragonKwota(suma[1]) : null,
        data: iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : null,
    };
}

/**
 * Pozycje z kategoriami → podziały transakcji: jeden na kategorię, kwota dodatnia
 * (znak bierze się z transakcji), opis = nazwy pozycji. Pozycja bez kategorii idzie
 * na kategorię sklepu. Wszystko w kategorii sklepu = brak podziałów.
 */
function podzialyZParagonu(pozycje, kategoriaSklepu) {
    const grupy = new Map();
    for (const p of pozycje) {
        const grosze = Math.round(Number(p.kwota) * 100);
        if (!(grosze > 0)) continue;
        const kat = p.kategoria || kategoriaSklepu;
        const g = grupy.get(kat) || { grosze: 0, nazwy: [] };
        g.grosze += grosze;
        g.nazwy.push(p.nazwa);
        grupy.set(kat, g);
    }
    if (grupy.size === 1 && grupy.has(kategoriaSklepu)) return [];
    return [...grupy].map(([category, g]) => ({
        category, amount: g.grosze / 100, desc: g.nazwy.join(', ').slice(0, 255),
    }));
}

// --- Panel w formularzu transakcji ---

const paragon = { aktywny: false, pozycje: [], suma: null, tekst: '', tryb: 'rozbij' };
let tesseractLadowanie = null;

function paragonEl(id) { return document.getElementById(id); }

function pokazKrokParagonu(krok) {
    paragonEl('paragon-panel').classList.remove('hidden');
    ['zgoda', 'start', 'postep', 'wynik'].forEach(k => paragonEl('paragon-' + k).classList.toggle('hidden', k !== krok));
}

function otworzParagon() {
    pokazKrokParagonu(paragonAlfa ? 'start' : 'zgoda');
}

function zamknijParagon() {
    Object.assign(paragon, { aktywny: false, pozycje: [], suma: null, tekst: '' });
    paragonEl('paragon-plik').value = '';
    paragonEl('paragon-panel').classList.add('hidden');
}

async function ustawAlfeParagonow(wlacz) {
    try {
        const r = await fetch('/api/receipts/alpha', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: wlacz }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Nie udało się zapisać.');
        paragonAlfa = wlacz;
        if (wlacz) pokazKrokParagonu('start'); else zamknijParagon();
        showToast(wlacz ? 'Włączono paragony (alfa).' : 'Wyłączono paragony (alfa).', 'success');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function zaladujTesseract() {
    if (!tesseractLadowanie) {
        tesseractLadowanie = new Promise((ok, blad) => {
            const s = document.createElement('script');
            s.src = PARAGON_VENDOR + 'tesseract.min.js';
            s.onload = ok;
            s.onerror = () => { tesseractLadowanie = null; blad(new Error('Nie udało się pobrać modułu odczytu.')); };
            document.head.append(s);
        });
    }
    return tesseractLadowanie;
}

// Zdjęcie z telefonu (12 Mpx) zmniejszone do szerokości, przy której litery mają
// ok. 20–30 px — tyle potrzebuje Tesseract; większe tylko spowalnia odczyt.
async function przygotujZdjecie(plik) {
    const bmp = await createImageBitmap(plik, { imageOrientation: 'from-image' });
    const skala = Math.min(1, 2000 / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * skala);
    c.height = Math.round(bmp.height * skala);
    const ctx = c.getContext('2d');
    ctx.filter = 'grayscale(1) contrast(1.3)';  // Safari starszy niż 18 pomija filtr — odczyt i tak działa
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    return c;
}

function postepParagonu(m) {
    const opisy = {
        'loading tesseract core': 'Uruchamiam odczyt…',
        'loading language traineddata': 'Pobieram słownik języka polskiego (2,6 MB, tylko za pierwszym razem)…',
        'recognizing text': 'Czytam paragon…',
    };
    const opis = opisy[m.status];
    if (opis) paragonEl('paragon-postep-tekst').textContent = `${opis} ${Math.round((m.progress || 0) * 100)}%`;
}

async function odczytajParagon(plik) {
    if (!plik) return;
    pokazKrokParagonu('postep');
    paragonEl('paragon-postep-tekst').textContent = 'Przygotowuję zdjęcie…';
    let worker = null;
    try {
        const [zdjecie] = await Promise.all([przygotujZdjecie(plik), zaladujTesseract()]);
        const abs = p => new URL(PARAGON_VENDOR + p, location.href).href;
        // shortcut: tylko rdzeń z SIMD — telefon sprzed 2023 r. zobaczy błąd; dołożyć
        // tesseract-core-lstm.wasm.js, jeśli ktoś zgłosi.
        worker = await Tesseract.createWorker('pol', 1, {
            workerPath: abs('worker.min.js'),
            corePath: abs('tesseract-core-simd-lstm.wasm.js'),
            langPath: abs('').replace(/\/$/, ''),
            logger: postepParagonu,
        });
        // 4 = jedna kolumna tekstu o różnej wielkości; odstępy zostają, bo dzielą nazwę od kwot.
        await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
        const { data } = await worker.recognize(zdjecie);
        pokazWynikParagonu(data.text || '');
    } catch (err) {
        console.error(err);
        showToast('Nie udało się odczytać paragonu: ' + err.message, 'error');
        pokazKrokParagonu('start');
    } finally {
        worker?.terminate();  // zwalnia ok. 100 MB pamięci telefonu
        paragonEl('paragon-plik').value = '';
    }
}

function pokazWynikParagonu(tekst) {
    const odczyt = rozbierzParagon(tekst);
    Object.assign(paragon, { aktywny: true, tekst, suma: odczyt.suma, pozycje: odczyt.pozycje.map(p => ({ ...p, kategoria: '' })) });
    paragonEl('paragon-tekst').textContent = tekst;

    // Suma i data z paragonu trafiają do formularza jak wpisane ręcznie — szybki wpis ich nie nadpisze.
    const kwota = odczyt.suma ?? sumaPozycjiParagonu();
    if (kwota > 0) { document.getElementById('tx-amount').value = kwota.toFixed(2); szybkiWpis.reczne.add('kwota'); }
    if (odczyt.data) { document.getElementById('tx-date').value = odczyt.data; szybkiWpis.reczne.add('data'); }
    podsumujWpis();  // belka panelu: „Zapisze: …” zamiast „Brakuje: kwoty”

    pokazKrokParagonu('wynik');
    rysujParagon();
}

function sumaPozycjiParagonu() {
    return paragon.pozycje.reduce((s, p) => s + Math.round(Number(p.kwota) * 100), 0) / 100;
}

function rysujParagon() {
    const kategorieWydatkow = categories.filter(c => c.type === 'expense' && !c.is_system_category);
    const rozbij = paragon.tryb === 'rozbij';
    paragonEl('paragon-pozycje').innerHTML = paragon.pozycje.map((p, i) => `
        <li class="flex flex-wrap items-center gap-2 py-2 border-b border-slate-200" data-i="${i}">
            <input type="text" data-pole="nazwa" value="${escapeHtml(p.nazwa)}" maxlength="100" aria-label="Nazwa pozycji"
                class="flex-1 min-w-[10rem] p-2 border border-slate-300 rounded-lg text-sm bg-white">
            <input type="number" data-pole="kwota" value="${Number(p.kwota).toFixed(2)}" step="0.01" min="0" aria-label="Kwota pozycji"
                class="w-24 p-2 border border-slate-300 rounded-lg text-sm bg-white text-right tabular-nums">
            ${rozbij ? `<select data-pole="kategoria" aria-label="Kategoria pozycji" class="flex-1 min-w-[10rem] p-2 border border-slate-300 rounded-lg text-sm bg-white">
                <option value="">jak cała transakcja</option>
                ${kategorieWydatkow.map(c => `<option value="${escapeHtml(c.name)}" ${c.name === p.kategoria ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>` : ''}
            <button type="button" data-akcja="usun" aria-label="Usuń pozycję" class="px-2 text-slate-400 hover:text-rose-600">✕</button>
        </li>`).join('') || '<li class="py-2 text-slate-500">Nie rozpoznano pozycji. Dodaj je ręcznie albo spróbuj wyraźniejszego zdjęcia.</li>';
    podsumujParagon();
}

function podsumujParagon() {
    const suma = sumaPozycjiParagonu();
    const kwota = Number(document.getElementById('tx-amount').value) || 0;
    const czesci = [`Pozycje: ${formatKwota(suma)} PLN`];
    if (paragon.suma != null) czesci.push(`suma z paragonu: ${formatKwota(paragon.suma)} PLN`);
    let uwaga = '';
    if (paragon.tryb === 'rozbij' && Math.round(suma * 100) > Math.round(kwota * 100)) {
        uwaga = ' Suma pozycji jest większa niż kwota transakcji — popraw pozycje albo kwotę.';
    } else if (paragon.tryb === 'rozbij' && Math.round(suma * 100) < Math.round(kwota * 100)) {
        uwaga = ' Brakująca część zostanie w kategorii całej transakcji.';
    }
    paragonEl('paragon-suma').textContent = czesci.join(', ') + '.' + uwaga;
}

/** Podziały do wysłania z transakcją; [] gdy paragon nieaktywny albo tryb „kategoria sklepu”. */
function podzialyParagonuDoZapisu(kategoriaSklepu, kwotaTransakcji) {
    if (!paragon.aktywny || paragon.tryb !== 'rozbij') return [];
    const podzialy = podzialyZParagonu(paragon.pozycje, kategoriaSklepu);
    const suma = podzialy.reduce((s, p) => s + Math.round(p.amount * 100), 0);
    if (suma > Math.round(Math.abs(kwotaTransakcji) * 100)) {
        throw new Error('Suma pozycji z paragonu jest większa niż kwota transakcji.');
    }
    return podzialy;
}

function initParagon() {
    const panel = paragonEl('paragon-panel');
    if (!panel) return;
    paragonEl('paragon-btn').addEventListener('click', otworzParagon);
    paragonEl('paragon-zgoda-tak').addEventListener('click', () => ustawAlfeParagonow(true));
    paragonEl('paragon-wylacz').addEventListener('click', () => ustawAlfeParagonow(false));
    panel.querySelectorAll('[data-paragon-zamknij]').forEach(b => b.addEventListener('click', zamknijParagon));
    paragonEl('paragon-plik').addEventListener('change', e => odczytajParagon(e.target.files[0]));
    paragonEl('paragon-dodaj').addEventListener('click', () => {
        paragon.pozycje.push({ nazwa: '', kwota: 0, kategoria: '' });
        rysujParagon();
    });
    panel.querySelectorAll('input[name="paragon-tryb"]').forEach(r => r.addEventListener('change', () => {
        paragon.tryb = r.value;
        rysujParagon();
    }));
    document.getElementById('tx-amount').addEventListener('input', () => { if (paragon.aktywny) podsumujParagon(); });

    const lista = paragonEl('paragon-pozycje');
    lista.addEventListener('input', e => {
        const i = Number(e.target.closest('li')?.dataset.i);
        const nazwaPola = e.target.dataset.pole;
        if (!paragon.pozycje[i] || !nazwaPola) return;
        paragon.pozycje[i][nazwaPola] = nazwaPola === 'kwota' ? (Number(e.target.value) || 0) : e.target.value;
        podsumujParagon();
    });
    lista.addEventListener('click', e => {
        if (e.target.dataset.akcja !== 'usun') return;
        paragon.pozycje.splice(Number(e.target.closest('li').dataset.i), 1);
        rysujParagon();
    });
}

if (typeof document !== 'undefined' && document.getElementById('paragon-panel')) initParagon();
