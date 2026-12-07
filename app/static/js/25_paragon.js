// --- PARAGON (ALFA) ---
//
// Odczyt paragonu w przeglądarce (Tesseract.js z app/static/vendor). Na serwer trafiają
// tylko pozycje, które użytkownik zatwierdzi przy zapisie transakcji — jako podziały
// (TransactionSplit) per kategoria — i kategorie pozycji, które kazał zapamiętać.
// Zdjęcie opuszcza telefon wyłącznie jako próbka do nauki, po osobnym kliknięciu
// i z zamalowanymi liniami wrażliwymi.
//
// Dwie części: czyste funkcje (rozbierzParagon, podzialyZParagonu, pamięć kategorii,
// zamalowanieProbki — testy w tests/js/paragon.test.js) i obsługa panelu #paragon-panel.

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

// --- Pamięć kategorii pozycji (jak kategoria domyślna kontrahenta) ---

/** Nazwa pozycji do porównań — tak samo jak klucz_pozycji() w receipt_service.py. */
function kluczPozycji(nazwa) {
    return String(nazwa || '').trim().split(/\s+/).join(' ').toLowerCase().slice(0, 100);
}

/** Pozycjom bez kategorii nadaje zapamiętaną, jeśli ta kategoria nadal jest na liście. */
function zastosujPamiec(pozycje, pamiec, nazwyKategorii) {
    return pozycje.map(p => {
        const kat = pamiec[kluczPozycji(p.nazwa)];
        return !p.kategoria && kat && nazwyKategorii.includes(kat) ? { ...p, kategoria: kat, zapamietana: true } : p;
    });
}

/** Pozycje z zaznaczonym „zapamiętaj” → [{name, category_id}]; kategoria transakcji (pusta) = zapomnij. */
function wpisyPamieci(pozycje, kategorie) {
    return pozycje.filter(p => p.zapamietaj && kluczPozycji(p.nazwa)).flatMap(p => {
        if (!p.kategoria) return [{ name: p.nazwa, category_id: null }];
        const kat = kategorie.find(c => c.name === p.kategoria && c.type === 'expense');
        return kat ? [{ name: p.nazwa, category_id: kat.id }] : [];
    });
}

// --- Próbka do nauki: co zamalować na zdjęciu ---

// Szerzej niż RE_PARAGON_WRAZLIWA: OCR myli „NIP” z „N1P”, a NIP bywa bez słowa „NIP” (10 cyfr z kreskami).
const RE_PARAGON_ZAMALUJ = /n[il1|]p|kart[aye]|klient|\*{3,}|(?:\d[\s-]?){10}/i;

/**
 * Linie z OCR [{text, bbox: {y0, y1}}] → { obszary: [{y, h}], tekst } albo null.
 * Zamalowane (pełną szerokością): linie wrażliwe i wszystko poniżej linii z sumą —
 * tam drukarki stawiają kartę, numer klienta i NIP nabywcy. Bez sumy nie wiadomo, gdzie
 * kończą się pozycje, więc próbki nie da się bezpiecznie przygotować (null).
 */
function zamalowanieProbki(linie, wysokosc) {
    const iSuma = linie.findIndex(l => RE_PARAGON_SUMA.test(l.text));
    if (iSuma < 0) return null;
    const margines = 4;
    const doSumy = linie.slice(0, iSuma + 1);
    const obszary = doSumy.filter(l => RE_PARAGON_ZAMALUJ.test(l.text))
        .map(l => ({ y: Math.max(0, l.bbox.y0 - margines), h: l.bbox.y1 - l.bbox.y0 + 2 * margines }));
    const podSuma = linie[iSuma].bbox.y1 + margines;
    obszary.push({ y: podSuma, h: Math.max(0, wysokosc - podSuma) });
    const tekst = doSumy.filter(l => !RE_PARAGON_ZAMALUJ.test(l.text)).map(l => l.text.trim()).join('\n');
    return { obszary, tekst };
}

// --- Panel w formularzu transakcji ---

const paragon = { aktywny: false, pozycje: [], suma: null, tekst: '', tryb: 'rozbij', pamiec: {}, zdjecie: null, linie: [] };
let tesseractLadowanie = null;

function paragonEl(id) { return document.getElementById(id); }

function pokazKrokParagonu(krok) {
    paragonEl('paragon-panel').classList.remove('hidden');
    ['zgoda', 'start', 'postep', 'wynik'].forEach(k => paragonEl('paragon-' + k).classList.toggle('hidden', k !== krok));
}

function otworzParagon() {
    pokazKrokParagonu(paragonAlfa ? 'start' : 'zgoda');
    paragonEl('paragon-probki-usun').classList.toggle('hidden', !paragonProbki);
}

function zamknijParagon() {
    Object.assign(paragon, { aktywny: false, pozycje: [], suma: null, data: null, tekst: '', zdjecie: null, linie: [] });
    paragonEl('paragon-plik').value = '';
    paragonEl('paragon-probka').classList.add('hidden');
    // Kwota i data zostają w formularzu, ale już nie „z paragonu”.
    document.querySelectorAll('[data-wpis-znacznik]').forEach(el => { if (el.textContent === 'z paragonu') el.textContent = 'ręcznie'; });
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
        const [zdjecie, pamiec] = await Promise.all([przygotujZdjecie(plik), pobierzPamiecParagonu(), zaladujTesseract()]);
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
        // Linie z położeniem (blocks) są potrzebne tylko do zamalowania próbki do nauki.
        const { data } = await worker.recognize(zdjecie, {}, { text: true, blocks: true });
        Object.assign(paragon, {
            pamiec, zdjecie,
            linie: (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)),
        });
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
    Object.assign(paragon, { aktywny: true, tekst, suma: odczyt.suma, data: odczyt.data, pozycje: zastosujPamiec(odczyt.pozycje.map(p => ({ ...p, kategoria: '' })), paragon.pamiec, categories.map(c => c.name)) });
    paragonEl('paragon-probka').classList.add('hidden');
    paragonEl('paragon-probka-btn').classList.toggle('hidden', !paragonProbki);
    paragonEl('paragon-tekst').textContent = tekst;

    // Suma i data z paragonu trafiają do formularza jak wpisane ręcznie — szybki wpis ich nie nadpisze.
    const kwota = odczyt.suma ?? sumaPozycjiParagonu();
    const znacznik = klucz => document.querySelector(`[data-wpis-znacznik="${klucz}"]`);
    if (kwota > 0) {
        document.getElementById('tx-amount').value = kwota.toFixed(2);
        szybkiWpis.reczne.add('kwota');
        znacznik('kwota').textContent = 'z paragonu';
    }
    if (odczyt.data) {
        document.getElementById('tx-date').value = odczyt.data;
        szybkiWpis.reczne.add('data');
        znacznik('data').textContent = 'z paragonu';
    }
    podsumujWpis();  // belka panelu: „Zapisze: …” zamiast „Brakuje: kwoty”

    pokazKrokParagonu('wynik');
    rysujParagon();
}

function sumaPozycjiParagonu() {
    return paragon.pozycje.reduce((s, p) => s + Math.round(Number(p.kwota) * 100), 0) / 100;
}

function kategoriaSklepu() {
    return document.getElementById('tx-category').value;
}

// Jedna pozycja = jeden wiersz (nazwa i kwota edytowalne w miejscu), pod spodem etykieta kategorii.
// Pozycja bez własnej kategorii idzie na kategorię całej transakcji — etykieta przerywana.
function rysujParagon() {
    const pozycje = paragon.tryb === 'rozbij';
    const data = paragon.data ? paragon.data.split('-').reverse().slice(0, 2).join('.') : '';
    paragonEl('paragon-data').textContent = data;
    paragonEl('paragon-pozycje').innerHTML = paragon.pozycje.map((p, i) => `
        <li data-i="${i}">
            <div class="paragon-wiersz">
                <input type="text" data-pole="nazwa" value="${escapeHtml(p.nazwa)}" maxlength="100" aria-label="Nazwa pozycji" placeholder="nazwa">
                <input type="number" data-pole="kwota" value="${Number(p.kwota).toFixed(2)}" step="0.01" min="0" inputmode="decimal" aria-label="Kwota pozycji">
                <button type="button" data-akcja="usun" aria-label="Usuń pozycję">✕</button>
            </div>
            ${pozycje ? `<button type="button" data-akcja="kategoria" class="paragon-kat${p.kategoria ? '' : ' paragon-kat-sklep'}">${p.zapamietana || (p.zapamietaj && p.kategoria) ? '<span class="paragon-zakladka" title="zapamiętana kategoria" aria-label="zapamiętana kategoria"></span>' : ''}${escapeHtml(p.kategoria || kategoriaSklepu() || 'wybierz kategorię')}</button>` : ''}
        </li>`).join('') || '<li class="paragon-pusto">Nie rozpoznano pozycji. Dodaj je ręcznie albo spróbuj wyraźniejszego zdjęcia.</li>';
    paragonEl('paragon-legenda').classList.toggle('hidden', !pozycje || !paragon.pozycje.length);
    podsumujParagon();
}

function podsumujParagon() {
    const grosze = v => Math.round(Number(v) * 100);
    const suma = sumaPozycjiParagonu();
    const el = paragonEl('paragon-suma');
    let opis = `Pozycje ${formatKwota(suma)}`;
    let stan = '', klasa = '';
    if (paragon.suma != null) {
        opis += ` · paragon ${formatKwota(paragon.suma)}`;
        const roznica = grosze(paragon.suma) - grosze(suma);
        if (roznica === 0) { stan = '✓ zgadza się'; klasa = 'paragon-ok'; }
        else { stan = `różnica ${formatKwota(Math.abs(roznica) / 100)}`; klasa = 'paragon-blad'; }
    } else {
        stan = 'suma paragonu nieodczytana';
    }
    const kwota = Number(document.getElementById('tx-amount').value) || 0;
    if (paragon.tryb === 'rozbij' && grosze(suma) > grosze(kwota)) {
        stan = 'pozycje większe niż kwota transakcji'; klasa = 'paragon-blad';
    }
    el.innerHTML = `<span>${escapeHtml(opis)}</span><b class="${klasa}">${escapeHtml(stan)}</b>`;
}

// --- Wybór kategorii pozycji: lista od dołu ekranu ---

let paragonWybierana = null;  // indeks pozycji, której kategorię zmieniamy

function otworzWyborKategorii(i) {
    paragonWybierana = i;
    const p = paragon.pozycje[i];
    paragonEl('paragon-wybor-pozycja').textContent = `${p.nazwa} · ${formatKwota(Number(p.kwota))}`;
    const opcja = (wartosc, etykieta) => `<li><button type="button" data-kategoria="${escapeHtml(wartosc)}"
        class="${p.kategoria === wartosc ? 'paragon-akt' : ''}">${escapeHtml(etykieta)}</button></li>`;
    paragonEl('paragon-wybor-lista').innerHTML =
        opcja('', `jak cała transakcja${kategoriaSklepu() ? ` (${kategoriaSklepu()})` : ''}`)
        + categories.filter(c => c.type === 'expense' && !c.is_system_category).map(c => opcja(c.name, c.name)).join('');
    paragonEl('paragon-nowa-kat-nazwa').value = '';
    paragonEl('paragon-zapamietaj').checked = true;
    paragonEl('paragon-wybor').classList.remove('hidden');
}

function zamknijWyborKategorii() {
    paragonWybierana = null;
    paragonEl('paragon-wybor').classList.add('hidden');
}

function wybierzKategoriePozycji(nazwa) {
    const p = paragon.pozycje[paragonWybierana];
    if (p) Object.assign(p, { kategoria: nazwa, zapamietana: false, zapamietaj: paragonEl('paragon-zapamietaj').checked });
    zamknijWyborKategorii();
    rysujParagon();
}

async function dodajKategorieZParagonu(e) {
    e.preventDefault();
    const nazwa = paragonEl('paragon-nowa-kat-nazwa').value.trim();
    if (!nazwa) return;
    try {
        const r = await fetch('/api/categories', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: nazwa, type: 'expense' }),
        });
        const wynik = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(wynik.error || 'Nie udało się dodać kategorii.');
        categories.push(wynik);
        updateCategorySelects();
        wybierzKategoriePozycji(wynik.name);
        showToast(`Dodano kategorię: ${wynik.name}`, 'success');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function pobierzPamiecParagonu() {
    try {
        const r = await fetch('/api/receipts/categories');
        return r.ok ? (await r.json()).items : {};
    } catch {
        return {};  // bez pamięci odczyt działa dalej, tylko bez podpowiedzi
    }
}

/** Po zapisie transakcji: kategorie pozycji z zaznaczonym „zapamiętaj”. */
async function zapiszPamiecParagonu() {
    const items = paragon.aktywny ? wpisyPamieci(paragon.pozycje, categories) : [];
    if (!items.length) return;
    try {
        const r = await fetch('/api/receipts/categories', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'błąd serwera');
    } catch (err) {
        showToast('Transakcja zapisana, ale nie udało się zapamiętać kategorii pozycji: ' + err.message, 'error');
    }
}

// --- Próbka do nauki: podgląd z zamalowaniem, wysyłka dopiero po „Wyślij” ---

let paragonProbka = null;  // { canvas, tekst } przygotowanej próbki

function przygotujProbke() {
    const zr = paragon.zdjecie;
    const zamalowanie = zr && zamalowanieProbki(paragon.linie, zr.height);
    if (!zamalowanie) {
        showToast('Nie widzę na zdjęciu linii z sumą, więc nie umiem bezpiecznie zamalować końca paragonu. Próbki z tego zdjęcia nie wyślę.', 'error');
        return;
    }
    const c = document.createElement('canvas');
    c.width = zr.width;
    c.height = zr.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(zr, 0, 0);
    ctx.fillStyle = '#000';
    zamalowanie.obszary.forEach(o => ctx.fillRect(0, o.y, c.width, o.h));
    paragonProbka = { canvas: c, tekst: zamalowanie.tekst };
    paragonEl('paragon-probka-podglad').src = c.toDataURL('image/jpeg', 0.6);
    paragonEl('paragon-probka').classList.remove('hidden');
    paragonEl('paragon-probka').scrollIntoView({ block: 'nearest' });
}

async function wyslijProbke() {
    if (!paragonProbka) return;
    const przycisk = paragonEl('paragon-probka-wyslij');
    przycisk.disabled = true;
    try {
        const zdjecie = await new Promise(ok => paragonProbka.canvas.toBlob(ok, 'image/jpeg', 0.8));
        const dane = new FormData();
        dane.append('image', zdjecie, 'paragon.jpg');
        dane.append('opis', JSON.stringify({
            pozycje: paragon.pozycje.map(p => ({ nazwa: p.nazwa, kwota: Number(p.kwota) || 0 })),
            suma: paragon.suma,
            tekst: paragonProbka.tekst,
        }));
        const r = await fetch('/api/receipts/samples', { method: 'POST', body: dane });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Nie udało się wysłać próbki.');
        paragonEl('paragon-probka').classList.add('hidden');
        paragonEl('paragon-probka-btn').classList.add('hidden');  // jedna próbka z jednego zdjęcia
        showToast('Dziękuję! Próbka trafiła na serwer i zniknie po 30 dniach.', 'success');
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        przycisk.disabled = false;
    }
}

async function usunProbki() {
    if (!confirm('Usunąć z serwera wszystkie wysłane przez Ciebie próbki paragonów? Tego nie można cofnąć.')) return;
    try {
        const r = await fetch('/api/receipts/samples', { method: 'DELETE' });
        if (!r.ok) throw new Error('Nie udało się usunąć próbek.');
        const { deleted } = await r.json();
        showToast(deleted ? `Usunięto próbki: ${deleted}.` : 'Nie było żadnych próbek do usunięcia.', 'success');
    } catch (err) {
        showToast(err.message, 'error');
    }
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
    // Na komputerze rząd skrótów jest ukryty (@ i > są na klawiaturze) — zostaje w nim sam paragon.
    const skroty = document.getElementById('tx-quick-tokens');
    if (!ekranDotykowy()) {
        skroty.classList.remove('hidden');
        skroty.classList.add('flex');
        skroty.querySelectorAll('[data-znacznik]').forEach(b => b.classList.add('hidden'));
        paragonEl('paragon-btn').classList.remove('flex-1');
    }
    paragonEl('paragon-btn').addEventListener('click', otworzParagon);
    paragonEl('paragon-zgoda-tak').addEventListener('click', () => ustawAlfeParagonow(true));
    paragonEl('paragon-wylacz').addEventListener('click', () => ustawAlfeParagonow(false));
    panel.querySelectorAll('[data-paragon-zamknij]').forEach(b => b.addEventListener('click', zamknijParagon));
    paragonEl('paragon-plik').addEventListener('change', e => odczytajParagon(e.target.files[0]));
    paragonEl('paragon-dodaj').addEventListener('click', () => {
        paragon.pozycje.push({ nazwa: '', kwota: 0, kategoria: '' });
        rysujParagon();
        paragonEl('paragon-pozycje').lastElementChild?.querySelector('input')?.focus();
    });
    panel.querySelectorAll('input[name="paragon-tryb"]').forEach(r => r.addEventListener('change', () => {
        paragon.tryb = r.value;
        rysujParagon();
    }));
    document.getElementById('tx-amount').addEventListener('input', () => { if (paragon.aktywny) podsumujParagon(); });
    // Etykiety „jak cała transakcja” pokazują kategorię transakcji — idą za jej zmianą.
    document.getElementById('tx-category').addEventListener('change', () => { if (paragon.aktywny) rysujParagon(); });

    const lista = paragonEl('paragon-pozycje');
    lista.addEventListener('input', e => {
        const i = Number(e.target.closest('li')?.dataset.i);
        const nazwaPola = e.target.dataset.pole;
        if (!paragon.pozycje[i] || !nazwaPola) return;
        paragon.pozycje[i][nazwaPola] = nazwaPola === 'kwota' ? (Number(e.target.value) || 0) : e.target.value;
        podsumujParagon();
    });
    lista.addEventListener('click', e => {
        const przycisk = e.target.closest('[data-akcja]');
        if (!przycisk) return;
        const i = Number(przycisk.closest('li').dataset.i);
        if (przycisk.dataset.akcja === 'kategoria') return otworzWyborKategorii(i);
        paragon.pozycje.splice(i, 1);
        rysujParagon();
    });

    const wybor = paragonEl('paragon-wybor');
    wybor.querySelectorAll('[data-paragon-wybor-zamknij]').forEach(b => b.addEventListener('click', zamknijWyborKategorii));
    paragonEl('paragon-wybor-lista').addEventListener('click', e => {
        const b = e.target.closest('[data-kategoria]');
        if (b) wybierzKategoriePozycji(b.dataset.kategoria);
    });
    paragonEl('paragon-nowa-kat').addEventListener('submit', dodajKategorieZParagonu);

    paragonEl('paragon-probka-btn').addEventListener('click', przygotujProbke);
    paragonEl('paragon-probka-wyslij').addEventListener('click', wyslijProbke);
    paragonEl('paragon-probka-anuluj').addEventListener('click', () => paragonEl('paragon-probka').classList.add('hidden'));
    paragonEl('paragon-probki-usun').addEventListener('click', usunProbki);
}

if (typeof document !== 'undefined' && document.getElementById('paragon-panel')) initParagon();
