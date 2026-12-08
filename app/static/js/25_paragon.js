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
// „MLEKO 2 x3,49 6,98 C”, „1 szt x 4,99 4,99C”, „0,754 kg x 5,99 4,52 C”, „1 * 15,49 15,49 A”,
// po OCR też „2.x3,49 - 6,98: C”
const RE_PARAGON_ILOSC = new RegExp(String.raw`(?:^|\s)\d+(?:[.,]\d{1,3})?[.,:;]?\s*(?:szt\.?|kg|op\.?|l)?\s*[x×*]\s*${PARAGON_K}${PARAGON_J}+(${PARAGON_K})${PARAGON_J}*[A-G]?\W*$`, 'i');
// Druga linia pozycji bez liter, gdy OCR zgubił „x”/„*” albo literę PTU: „1   4   7,49 7,49”.
// Bierzemy ostatnią kwotę, a nazwę z poprzedniej linii.
const RE_PARAGON_BEZ_NAZWY = new RegExp(String.raw`^[^\p{L}]*?(${PARAGON_K})${PARAGON_J}*[A-G]?\W*$`, 'u');
// Kod produktu przed nazwą („88042334 ZAWÓR KUL…”, Leroy Merlin, Castorama) — to nie numer karty.
const RE_PARAGON_KOD = /^\d{5,14}\s+(?=.*\p{L})/u;
// „WODA 2,19 A” — sama wartość i litera stawki PTU
// Litera PTU po OCR bywa „ż”, „€” albo „4” zamiast „A”/„C”.
const RE_PARAGON_WARTOSC = new RegExp(String.raw`(?:^|\s|['"])(${PARAGON_K})${PARAGON_J}*[A-GżŻ€]\W*$`);
const RE_PARAGON_RABAT = new RegExp(String.raw`^\W*(?:rabat|upust|obni|promoc)\D*?(${PARAGON_K})${PARAGON_J}*[A-G]?\W*$`, 'i');
// Koniec listy pozycji: podsumowanie stawek PTU i suma.
const RE_PARAGON_KONIEC = /^\W*(sprzed|suma|ptu|razem|opodatk|sp\.?\s*op)/i;
// „SUMA PLN 22,98”, po OCR też „suMA PLN | s 40,82” — najwyżej jedna zabłąkana litera, żeby nie złapać „SUMA PTU”.
const RE_PARAGON_SUMA = new RegExp(String.raw`(?:suma|do\s+zap[lł]aty)[\s.:]*(?:pln)?[\s.:|_'"]*(?:\p{L}[\s.:|_'"]+)?(${PARAGON_K})`, 'iu');
// Linie rozliczenia płatności — druga, niezależna kopia sumy, gdy OCR przekręci „SUMA PLN”.
const RE_PARAGON_PLATNOSC = new RegExp(String.raw`^\W*(?:kart|got[oó]w|wp[lł]acono|blik|do\s+zap[lł]aty)[^\n]*?(${PARAGON_K})\W*$`, 'i');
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
 * Suma paragonu z kilku miejsc: „SUMA PLN” i linie płatności („Karta 22,98”).
 * Kandydat równy sumie pozycji wygrywa — dwa niezależne odczyty, które się zgadzają, rzadko
 * są oba błędne. Inaczej najczęstszy kandydat, a przy remisie „SUMA PLN”.
 */
function sumaParagonu(tekst, linie, pozycje) {
    const grosze = v => Math.round(v * 100);
    const kandydaci = [
        ...[...tekst.matchAll(new RegExp(RE_PARAGON_SUMA, 'giu'))].map(m => paragonKwota(m[1])),
        ...linie.map(l => l.match(RE_PARAGON_PLATNOSC)).filter(Boolean).map(m => paragonKwota(m[1])),
    ].filter(k => k > 0);
    if (!kandydaci.length) return null;
    const sumaPozycji = pozycje.reduce((s, p) => s + grosze(p.kwota), 0);
    const zgodny = kandydaci.find(k => grosze(k) === sumaPozycji);
    if (zgodny) return zgodny;
    const ile = k => kandydaci.filter(x => grosze(x) === grosze(k)).length;
    return kandydaci.reduce((naj, k) => (ile(k) > ile(naj) ? k : naj));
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

    for (const surowa of linie.slice(start + 1)) {
        if (RE_PARAGON_KONIEC.test(surowa)) break;
        const linia = surowa.replace(RE_PARAGON_KOD, '');
        if (RE_PARAGON_WRAZLIWA.test(linia)) continue;

        const rabat = linia.match(RE_PARAGON_RABAT);
        if (rabat) {
            const ostatnia = pozycje[pozycje.length - 1];
            const poRabacie = ostatnia ? Math.round((ostatnia.kwota - Math.abs(paragonKwota(rabat[1]))) * 100) / 100 : -1;
            // Rabat większy niż pozycja to błąd odczytu (OCR czyta „-1,00” jako „61,00”) — pomijamy go.
            if (poRabacie >= 0) ostatnia.kwota = poRabacie;
            continue;
        }

        const m = linia.match(RE_PARAGON_ILOSC) || linia.match(RE_PARAGON_WARTOSC)
            || (nazwaZPoprzedniej && linia.match(RE_PARAGON_BEZ_NAZWY));
        if (!m) {
            nazwaZPoprzedniej = paragonNazwa(linia);  // nazwa, a ilość i cena w następnej linii
            continue;
        }
        const przed = paragonNazwa(linia.slice(0, m.index));
        // „1 4 7,49 7,49 A” bez liter to nie nazwa, tylko zgubiona ilość — nazwa jest linię wyżej.
        const nazwa = (/\p{L}/u.test(przed) ? przed : '') || nazwaZPoprzedniej;
        nazwaZPoprzedniej = '';
        const kwota = paragonKwota(m[1]);
        if (nazwa && kwota > 0) pozycje.push({ nazwa, kwota });
    }

    const iso = (tekst || '').match(/\b(20\d\d)[-.\/](\d\d)[-.\/](\d\d)\b/);
    const dmy = (tekst || '').match(/\b(\d\d)[-.\/](\d\d)[-.\/](20\d\d)\b/);
    return {
        pozycje,
        suma: sumaParagonu(tekst || '', linie, pozycje),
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
    const bezpieczne = doSumy.filter(l => !RE_PARAGON_ZAMALUJ.test(l.text));
    return { obszary, tekst: bezpieczne.map(l => l.text.trim()).join('\n'), linie: bezpieczne };
}

// --- Oznaczanie paragonu do nauki odczytu (narzędzie, plik zostaje u użytkownika) ---

const PARAGON_ETYKIETY = { sklep: 'Sklep', data: 'Data', pozycja: 'Pozycja', suma: 'Suma' };

/** Słowa z OCR, których środek leży w ramce {x, y, w, h} — podpowiedź wartości oznaczenia. */
function tekstWRamce(linie, r) {
    const wRamce = s => {
        const cx = (s.bbox.x0 + s.bbox.x1) / 2, cy = (s.bbox.y0 + s.bbox.y1) / 2;
        return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
    };
    return linie.map(l => (l.words || []).filter(wRamce).map(s => s.text).join(' ')).filter(Boolean).join(' ');
}

/** Ostatnia kwota w tekście, w groszach („MLEKO 2 x3,49 6,98 C” → 698), albo null. */
function kwotaOznaczenia(tekst) {
    const m = [...String(tekst || '').matchAll(new RegExp(PARAGON_K, 'g'))].pop();
    return m ? Math.round(paragonKwota(m[0]) * 100) : null;
}

/**
 * Oznaczenia użytkownika [{etykieta, wartosc}] kontra odczyt z rozbierzParagon →
 * { pozycje: {trafione, wszystkie, nadmiarowe, chybione: [oznaczenia]}, suma, data }.
 * Pozycje porównywane po kwocie (każda kwota odczytu liczy się raz); suma i data:
 * true/false, null gdy nieoznaczone.
 */
function ocenOdczyt(oznaczenia, odczyt) {
    const odczytane = odczyt.pozycje.map(p => Math.round(p.kwota * 100));
    const chybione = [];
    let wszystkie = 0;
    for (const o of oznaczenia.filter(o => o.etykieta === 'pozycja')) {
        const k = kwotaOznaczenia(o.wartosc);
        if (k == null) continue;
        wszystkie++;
        const i = odczytane.indexOf(k);
        if (i >= 0) odczytane.splice(i, 1);
        else chybione.push(o);
    }
    const suma = kwotaOznaczenia(oznaczenia.find(o => o.etykieta === 'suma')?.wartosc);
    const data = rozbierzParagon(oznaczenia.find(o => o.etykieta === 'data')?.wartosc || '').data;
    return {
        pozycje: { trafione: wszystkie - chybione.length, wszystkie, nadmiarowe: odczytane.length, chybione },
        suma: suma == null ? null : odczyt.suma != null && Math.round(odczyt.suma * 100) === suma,
        data: data == null ? null : data === odczyt.data,
    };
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
    paragonEl('paragon-oznacz').classList.add('hidden');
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

// --- Przygotowanie zdjęcia do odczytu ---
//
// Tesseract czyta dobrze czarny tekst na białym tle i gubi się na zdjęciu z ręki: tło, palce,
// cień i zmarszczki papieru zamienia w „litery”, a cały układ linii rozjeżdża się. Dlatego:
// 1) wycinamy sam paragon (najjaśniejszy prostokąt), 2) skalujemy go do stałej szerokości,
// 3) wyrównujemy oświetlenie (każdy piksel dzielony przez jasność papieru wokół niego),
// 4) zamieniamy na czysto czarno-białe przy progu PARAGON_PROGI[0].
// Funkcje liczące na tablicach (bez canvasa) mają testy w tests/js/paragon.test.js.

// ok. 40 znaków w linii paragonu → litery po ok. 30 px, tyle lubi Tesseract
const PARAGON_SZEROKOSC = 1200;
// Drugi próg (jaśniejszy) idzie w ruch tylko, gdy pierwszy odczyt się nie zgadza z sumą.
const PARAGON_PROGI = [0.6, 0.7];

/** Jasność 0–255 każdego piksela z RGBA. */
function jasnoscPikseli(rgba) {
    const g = new Float32Array(rgba.length / 4);
    for (let i = 0; i < g.length; i++) g[i] = 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2];
    return g;
}

/** Próg Otsu: jasność, która najlepiej dzieli piksele na „ciemne” i „jasne”. */
function progOtsu(g) {
    const hist = new Array(256).fill(0);
    g.forEach(v => hist[Math.min(255, v | 0)]++);
    let suma = 0;
    for (let i = 0; i < 256; i++) suma += i * hist[i];
    let sumaTla = 0, wagaTla = 0, najlepszy = 0, prog = 128;
    for (let i = 0; i < 256; i++) {
        wagaTla += hist[i];
        const wagaReszty = g.length - wagaTla;
        if (!wagaTla || !wagaReszty) continue;
        sumaTla += i * hist[i];
        const roznica = sumaTla / wagaTla - (suma - sumaTla) / wagaReszty;
        const v = wagaTla * wagaReszty * roznica * roznica;
        if (v > najlepszy) { najlepszy = v; prog = i; }
    }
    return prog;
}

/**
 * Prostokąt paragonu na małej kopii zdjęcia: najdłuższy ciąg kolumn, w których ponad połowa
 * pikseli jest jasna, potem to samo dla wierszy w tych kolumnach. { x, y, w, h } w pikselach
 * małej kopii, albo null, gdy nic sensownego (wtedy czytamy całe zdjęcie).
 */
function ramkaParagonu(g, w, h) {
    const prog = progOtsu(g);
    const najdluzszy = (n, udzial) => {
        let start = -1, najStart = 0, najDl = 0;
        for (let i = 0; i <= n; i++) {
            if (i < n && udzial(i) > 0.5) { if (start < 0) start = i; } else if (start >= 0) {
                if (i - start > najDl) { najDl = i - start; najStart = start; }
                start = -1;
            }
        }
        return [najStart, najStart + najDl];
    };
    const [x0, x1] = najdluzszy(w, x => { let c = 0; for (let y = 0; y < h; y++) c += g[y * w + x] > prog; return c / h; });
    const [y0, y1] = najdluzszy(h, y => { let c = 0; for (let x = x0; x < x1; x++) c += g[y * w + x] > prog; return c / Math.max(1, x1 - x0); });
    if (x1 - x0 < w * 0.2 || y1 - y0 < h * 0.2) return null;
    const m = Math.round(w * 0.02);  // margines, żeby nie uciąć liter przy krawędzi
    const x = Math.max(0, x0 - m), y = Math.max(0, y0 - m);
    return { x, y, w: Math.min(w, x1 + m) - x, h: Math.min(h, y1 + m) - y };
}

/**
 * Jasność podzielona przez jasność papieru wokół (tło = 90. percentyl w kwadratach `blok`,
 * rozmyte przez skalowanie) i rozciągnięta tak, że najciemniejsze 2% = czarne.
 * `tlo` to gotowe tło w pełnym rozmiarze (canvas robi rozmycie szybciej niż pętla). Wynik 0–1.
 */
function wyrownajOswietlenie(g, tlo) {
    const out = new Float32Array(g.length);
    for (let i = 0; i < g.length; i++) out[i] = Math.min(1, g[i] / Math.max(30, tlo[i]));
    const probka = Array.from(out.filter((_, i) => i % 7 === 0)).sort((a, b) => a - b);
    const czern = probka[Math.floor(probka.length * 0.02)] ?? 0;
    for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(1, (out[i] - czern) / Math.max(0.01, 0.92 - czern)));
    return out;
}

/** Jasność papieru w kwadratach blok×blok: 90. percentyl (litery są ciemne, więc ich nie liczy). */
function jasnoscTla(g, w, h, blok) {
    const bw = Math.ceil(w / blok), bh = Math.ceil(h / blok);
    const tlo = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
        const v = [];
        for (let y = by * blok; y < Math.min(h, (by + 1) * blok); y += 2)
            for (let x = bx * blok; x < Math.min(w, (bx + 1) * blok); x += 2) v.push(g[y * w + x]);
        v.sort((a, b) => a - b);
        tlo[by * bw + bx] = v[Math.floor(v.length * 0.9)];
    }
    return { tlo, bw, bh };
}

function nowyCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
}

/** Zdjęcie → { jasnosc (0–1, po wyrównaniu), w, h }; z tego progujZdjecie robi obraz dla OCR. */
async function przygotujZdjecie(plik) {
    const bmp = await createImageBitmap(plik, { imageOrientation: 'from-image' });
    const mw = 300, mh = Math.round(bmp.height * mw / bmp.width);
    const mala = nowyCanvas(mw, mh).getContext('2d', { willReadFrequently: true });
    mala.drawImage(bmp, 0, 0, mw, mh);
    const r = ramkaParagonu(jasnoscPikseli(mala.getImageData(0, 0, mw, mh).data), mw, mh) || { x: 0, y: 0, w: mw, h: mh };
    const k = bmp.width / mw;
    const zrodlo = { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k };

    const w = PARAGON_SZEROKOSC, h = Math.round(zrodlo.h * w / zrodlo.w);
    const ctx = nowyCanvas(w, h).getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, zrodlo.x, zrodlo.y, zrodlo.w, zrodlo.h, 0, 0, w, h);
    bmp.close?.();
    const g = jasnoscPikseli(ctx.getImageData(0, 0, w, h).data);

    // Tło liczone w kwadratach 30 px i rozciągnięte do pełnego rozmiaru z wygładzaniem.
    const { tlo, bw, bh } = jasnoscTla(g, w, h, 30);
    const male = nowyCanvas(bw, bh).getContext('2d');
    const img = male.createImageData(bw, bh);
    tlo.forEach((v, i) => { img.data.set([v, v, v, 255], 4 * i); });
    male.putImageData(img, 0, 0);
    const duze = nowyCanvas(w, h).getContext('2d', { willReadFrequently: true });
    duze.imageSmoothingQuality = 'high';
    duze.filter = 'blur(30px)';  // Safari starszy niż 18 pomija filtr — odczyt działa, trochę słabiej
    duze.drawImage(male.canvas, 0, 0, w, h);
    const tloPelne = jasnoscPikseli(duze.getImageData(0, 0, w, h).data);
    return { jasnosc: wyrownajOswietlenie(g, tloPelne), w, h };
}

/** Czarno-biały canvas dla OCR: jaśniejsze niż `prog` (0–1) = białe. */
function progujZdjecie(obraz, prog) {
    const c = nowyCanvas(obraz.w, obraz.h);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(obraz.w, obraz.h);
    for (let i = 0; i < obraz.jasnosc.length; i++) {
        const v = obraz.jasnosc[i] > prog ? 255 : 0;
        img.data[4 * i] = img.data[4 * i + 1] = img.data[4 * i + 2] = v;
        img.data[4 * i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c;
}

/** Czy odczyt jest spójny: suma pozycji równa sumie z paragonu. */
function paragonZgodny(odczyt) {
    const grosze = v => Math.round(v * 100);
    return odczyt.suma != null && odczyt.pozycje.length > 0
        && odczyt.pozycje.reduce((s, p) => s + grosze(p.kwota), 0) === grosze(odczyt.suma);
}

/** Lepszy z dwóch odczytów: spójny, potem z sumą, potem z większą liczbą pozycji. */
function lepszyOdczyt(a, b) {
    const ocena = o => (paragonZgodny(o) ? 1000 : 0) + (o.suma != null ? 100 : 0) + o.pozycje.length;
    return ocena(b) > ocena(a) ? b : a;
}

let paragonDrugiOdczyt = false;

function postepParagonu(m) {
    const opisy = {
        'loading tesseract core': 'Uruchamiam odczyt…',
        'loading language traineddata': 'Pobieram słownik języka polskiego (2,6 MB, tylko za pierwszym razem)…',
        'recognizing text': paragonDrugiOdczyt ? 'Suma się nie zgadza, czytam jeszcze raz…' : 'Czytam paragon…',
    };
    const opis = opisy[m.status];
    if (opis) paragonEl('paragon-postep-tekst').textContent = `${opis} ${Math.round((m.progress || 0) * 100)}%`;
}

async function odczytajParagon(plik) {
    if (!plik) return;
    pokazKrokParagonu('postep');
    paragonEl('paragon-postep-tekst').textContent = 'Przygotowuję zdjęcie…';
    paragonDrugiOdczyt = false;
    let worker = null;
    try {
        const [obraz, pamiec] = await Promise.all([przygotujZdjecie(plik), pobierzPamiecParagonu(), zaladujTesseract()]);
        const abs = p => new URL(PARAGON_VENDOR + p, location.href).href;
        // shortcut: tylko rdzeń z SIMD — telefon sprzed 2023 r. zobaczy błąd; dołożyć
        // tesseract-core-lstm.wasm.js, jeśli ktoś zgłosi.
        worker = await Tesseract.createWorker('pol', 1, {
            workerPath: abs('worker.min.js'),
            corePath: abs('tesseract-core-simd-lstm.wasm.js'),
            langPath: abs('').replace(/\/$/, ''),
            logger: postepParagonu,
        });
        // 6 = jeden blok tekstu: po wycięciu paragonu to dokładnie on; przy 4 Tesseract
        // potrafił wstawić datę z dołu paragonu między pozycje. Odstępy dzielą nazwę od kwot.
        await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
        const czytaj = async prog => {
            const zdjecie = progujZdjecie(obraz, prog);
            // Linie z położeniem (blocks) są potrzebne tylko do zamalowania próbki do nauki.
            const { data: ocr } = await worker.recognize(zdjecie, {}, { text: true, blocks: true });
            const tekst = ocr.text || '';
            return { zdjecie, tekst, ocr, ...rozbierzParagon(tekst) };
        };
        let wynik = await czytaj(PARAGON_PROGI[0]);
        if (!paragonZgodny(wynik)) {
            paragonDrugiOdczyt = true;
            wynik = lepszyOdczyt(wynik, await czytaj(PARAGON_PROGI[1]));
        }
        Object.assign(paragon, {
            pamiec, zdjecie: wynik.zdjecie,
            linie: (wynik.ocr.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)),
        });
        pokazWynikParagonu(wynik.tekst);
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
    paragonEl('paragon-oznacz').classList.add('hidden');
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

    // Rozjazd z sumą paragonu = pewny błąd odczytu: mówimy wprost, co zrobić, i dajemy skrót.
    const brakuje = paragon.suma != null ? grosze(paragon.suma) - grosze(suma) : 0;
    const ostrzezenie = paragon.suma == null
        ? 'Nie odczytałem sumy paragonu. Porównaj kwotę transakcji z paragonem.'
        : brakuje > 0 ? `Brakuje ${formatKwota(brakuje / 100)} do sumy paragonu: popraw kwotę pozycji albo dopisz brakującą.`
        : brakuje < 0 ? `Pozycje są o ${formatKwota(-brakuje / 100)} większe niż suma paragonu: popraw kwotę pozycji albo usuń zbędną.`
        : '';
    paragonEl('paragon-ostrzezenie').classList.toggle('hidden', !ostrzezenie);
    paragonEl('paragon-ostrzezenie-tekst').textContent = ostrzezenie;
    const dopisz = paragonEl('paragon-dopisz-roznice');
    dopisz.classList.toggle('hidden', !(brakuje > 0));
    dopisz.textContent = brakuje > 0 ? `+ Dopisz ${formatKwota(brakuje / 100)} jako pozycję` : '';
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

/** Zdjęcie z OCR z zamalowanymi liniami wrażliwymi → { canvas, tekst, linie } albo null (z komunikatem). */
function zamalowaneZdjecie() {
    const zr = paragon.zdjecie;
    const zamalowanie = zr && zamalowanieProbki(paragon.linie, zr.height);
    if (!zamalowanie) {
        showToast('Nie widzę na zdjęciu linii z sumą, więc nie umiem bezpiecznie zamalować końca paragonu. Z tego zdjęcia nie przygotuję próbki.', 'error');
        return null;
    }
    const c = nowyCanvas(zr.width, zr.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(zr, 0, 0);
    ctx.fillStyle = '#000';
    zamalowanie.obszary.forEach(o => ctx.fillRect(0, o.y, c.width, o.h));
    return { canvas: c, tekst: zamalowanie.tekst, linie: zamalowanie.linie };
}

function przygotujProbke() {
    const z = zamalowaneZdjecie();
    if (!z) return;
    const c = z.canvas;
    paragonProbka = { canvas: c, tekst: z.tekst };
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

// --- Oznaczanie elementów paragonu (narzędzie do nauki odczytu) ---
// Włączane raz adresem /?oznaczanie=1 (pamięta przeglądarka). Plik zostaje na urządzeniu —
// nic nie idzie na serwer, więc polityka prywatności się nie zmienia. Pliki mierzy
// `npm run zmierz-paragony -- <folder>`.

const oznaczanie = { zdjecie: null, linie: [], tekst: '', etykieta: 'pozycja', ramki: [], rysowana: null };
const OZNACZANIE_KOLORY = { sklep: PALETA.sliwka, data: PALETA.szalwia, pozycja: PALETA.lupek, suma: PALETA.ochra };

function otworzOznaczanie() {
    const z = zamalowaneZdjecie();
    if (!z) return;
    Object.assign(oznaczanie, { zdjecie: z.canvas, linie: z.linie, tekst: z.tekst, ramki: [], rysowana: null });
    const plotno = paragonEl('paragon-oznacz-plotno');
    plotno.width = z.canvas.width;
    plotno.height = z.canvas.height;
    paragonEl('paragon-oznacz').classList.remove('hidden');
    rysujOznaczanie();
    paragonEl('paragon-oznacz').scrollIntoView({ block: 'nearest' });
}

function rysujOznaczanie() {
    const plotno = paragonEl('paragon-oznacz-plotno');
    const ctx = plotno.getContext('2d');
    ctx.drawImage(oznaczanie.zdjecie, 0, 0);
    const skala = plotno.width / 300;  // płótno 1200 px pokazane w ok. 350 px — kreski i numery muszą być grube
    ctx.lineWidth = 2 * skala;
    ctx.font = `bold ${Math.round(10 * skala)}px sans-serif`;
    [...oznaczanie.ramki, oznaczanie.rysowana].filter(Boolean).forEach((r, i) => {
        ctx.strokeStyle = ctx.fillStyle = OZNACZANIE_KOLORY[r.etykieta];
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        if (r !== oznaczanie.rysowana) ctx.fillText(String(i + 1), r.x + 2 * skala, r.y + 11 * skala);
    });
    paragonEl('paragon-oznacz-lista').innerHTML = oznaczanie.ramki.map((r, i) => `
        <li data-i="${i}">
            <span class="paragon-oznacz-etykieta" style="background:${OZNACZANIE_KOLORY[r.etykieta]}">${i + 1}. ${PARAGON_ETYKIETY[r.etykieta]}</span>
            <input type="text" value="${escapeHtml(r.wartosc)}" aria-label="Poprawna wartość: ${PARAGON_ETYKIETY[r.etykieta]} ${i + 1}">
            <button type="button" aria-label="Usuń oznaczenie ${i + 1}">✕</button>
        </li>`).join('');
}

/** Punkt dotyku w pikselach zdjęcia (płótno jest pomniejszone przez CSS). */
function punktNaZdjeciu(e) {
    const plotno = paragonEl('paragon-oznacz-plotno');
    const r = plotno.getBoundingClientRect();
    return { x: (e.clientX - r.left) * plotno.width / r.width, y: (e.clientY - r.top) * plotno.height / r.height };
}

function pobierzOznaczenia() {
    const plik = {
        wersja: 1,
        utworzono: new Date().toISOString(),
        zdjecie: oznaczanie.zdjecie.toDataURL('image/jpeg', 0.8),
        tekst: oznaczanie.tekst,
        // Linie i słowa z położeniem — narzędzie pomiaru pokaże, co OCR przeczytał w chybionej ramce.
        linie: oznaczanie.linie.map(l => ({ text: l.text, bbox: l.bbox, words: (l.words || []).map(s => ({ text: s.text, bbox: s.bbox })) })),
        oznaczenia: oznaczanie.ramki,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(plik)], { type: 'application/json' }));
    a.download = `paragon-${plik.utworzono.slice(0, 19).replace(/[T:]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function initOznaczanie() {
    if (new URLSearchParams(location.search).has('oznaczanie')) localStorage.setItem('paragonOznaczanie', '1');
    if (localStorage.getItem('paragonOznaczanie') !== '1') return;
    paragonEl('paragon-oznacz-btn').classList.remove('hidden');
    paragonEl('paragon-oznacz-btn').addEventListener('click', otworzOznaczanie);
    paragonEl('paragon-oznacz-zamknij').addEventListener('click', () => paragonEl('paragon-oznacz').classList.add('hidden'));
    paragonEl('paragon-oznacz-pobierz').addEventListener('click', pobierzOznaczenia);
    paragonEl('paragon-oznacz-etykiety').addEventListener('change', e => { oznaczanie.etykieta = e.target.value; });

    const plotno = paragonEl('paragon-oznacz-plotno');
    let start = null;
    plotno.addEventListener('pointerdown', e => {
        start = punktNaZdjeciu(e);
        plotno.setPointerCapture(e.pointerId);
    });
    plotno.addEventListener('pointermove', e => {
        if (!start) return;
        const p = punktNaZdjeciu(e);
        oznaczanie.rysowana = { etykieta: oznaczanie.etykieta, x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
        rysujOznaczanie();
    });
    plotno.addEventListener('pointerup', () => {
        const r = oznaczanie.rysowana;
        start = null;
        oznaczanie.rysowana = null;
        if (r && r.w > 10 && r.h > 10) {  // zwykłe dotknięcie to nie ramka
            const zaokr = { etykieta: r.etykieta, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
            oznaczanie.ramki.push({ ...zaokr, wartosc: tekstWRamce(oznaczanie.linie, zaokr) });
        }
        rysujOznaczanie();
    });

    const lista = paragonEl('paragon-oznacz-lista');
    lista.addEventListener('input', e => {
        const r = oznaczanie.ramki[Number(e.target.closest('li').dataset.i)];
        if (r) r.wartosc = e.target.value;
    });
    lista.addEventListener('click', e => {
        if (!e.target.closest('button')) return;
        oznaczanie.ramki.splice(Number(e.target.closest('li').dataset.i), 1);
        rysujOznaczanie();
    });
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
    paragonEl('paragon-dopisz-roznice').addEventListener('click', () => {
        const brakuje = Math.round(paragon.suma * 100) - Math.round(sumaPozycjiParagonu() * 100);
        if (brakuje > 0) paragon.pozycje.push({ nazwa: 'Pozostałe z paragonu', kwota: brakuje / 100, kategoria: '' });
        rysujParagon();
    });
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
    initOznaczanie();
}

if (typeof document !== 'undefined' && document.getElementById('paragon-panel')) initParagon();
