// Paragon (alfa): rozbiór tekstu z OCR na pozycje i złożenie podziałów transakcji.
//
// OCR działa w przeglądarce, więc pytest tej ścieżki nie widzi. Błąd tutaj to kwota
// przypisana do złej kategorii albo podziały większe niż transakcja (serwer je odrzuci).

import { beforeAll, describe, expect, it } from 'vitest';
import { zaladujModuly } from './helpers.js';

beforeAll(() => {
    zaladujModuly('01_state.js', '04_helpers.js', '25_paragon.js');
});

// Typowy paragon z drukarki fiskalnej po OCR (literówki i rozjechane odstępy celowo).
const BIEDRONKA = `JERONIMO MARTINS POLSKA S.A.
ul. Żniwna 5, 62-025 Kostrzyn
NIP 779-10-11-327
2026-11-14                    nr wydr. 123456
PARAGON FISKALNY
MLEKO UHT 3,2% 1L      2 x3,49    6,98 C
CHLEB ZWYKŁY 500G      1 szt x 4,99   4,99C
Rabat                          -1,00
PAPIER TOAL. 8 ROLEK   1 x 15,99   15,99 A
BANANY LUZ
0,754 kg x 5,99   4,52 C
SPRZEDAŻ OPODATKOWANA A    15,99
PTU A 23,00%    2,99
SUMA PTU   3,52
SUMA PLN   26,48
Karta płatnicza  **** **** **** 1234
NIP nabywcy: 1234567890`;

describe('rozbierzParagon', () => {
    it('czyta pozycje, sumę i datę z typowego paragonu', () => {
        const p = rozbierzParagon(BIEDRONKA);
        expect(p.pozycje).toEqual([
            { nazwa: 'MLEKO UHT 3,2% 1L', kwota: 6.98 },
            { nazwa: 'CHLEB ZWYKŁY 500G', kwota: 3.99 },   // rabat odjęty od poprzedniej pozycji
            { nazwa: 'PAPIER TOAL. 8 ROLEK', kwota: 15.99 },
            { nazwa: 'BANANY LUZ', kwota: 4.52 },          // ilość i cena w drugiej linii
        ]);
        expect(p.suma).toBe(26.48);
        expect(p.data).toBe('2026-11-14');
    });

    it('nie bierze linii po sumie ani linii z numerem karty czy NIP-em', () => {
        const nazwy = rozbierzParagon(BIEDRONKA).pozycje.map(p => p.nazwa).join(' ');
        expect(nazwy).not.toMatch(/karta|nip|1234/i);
    });

    it('rozumie kropkę zamiast przecinka i datę w formacie DD.MM.RRRR', () => {
        const p = rozbierzParagon('PARAGON FISKALNY\nWODA 1,5L  1 x 2.19  2.19 A\n14.11.2026\nSUMA PLN 2.19');
        expect(p.pozycje).toEqual([{ nazwa: 'WODA 1,5L', kwota: 2.19 }]);
        expect(p.data).toBe('2026-11-14');
        expect(p.suma).toBe(2.19);
    });

    it('bez nagłówka PARAGON FISKALNY czyta od początku, a bez sumy zwraca null', () => {
        const p = rozbierzParagon('KAWA ZIARNISTA 1 x 39,99 39,99 A');
        expect(p.pozycje).toEqual([{ nazwa: 'KAWA ZIARNISTA', kwota: 39.99 }]);
        expect(p.suma).toBeNull();
        expect(p.data).toBeNull();
    });

    it('znosi śmieci, które wstawia OCR (tekst z prawdziwego odczytu zdjęcia)', () => {
        const ocr = 'PARAGON FISKALNY\n\nMLEKO UHT. 3,2% 1L     2.x3,49    6,98 C\nCHLEB ŻYTNI 500G      1. x4,99 - 4,99 C\n\n"Rabat                   61,00\n\n'
            + 'PAPIER TOAL. 8 ROLEK  1 x15,99 15,99 A\nJOGURT NATURALNY      3 x1,79 5,37: C\n\n. PŁYN DO NACZYŃ 1L     1 x8,49. \'8,49 A\n'
            + 'SPRZEDAŻ OPODATKOWANA A        24,48.\nSUMA: PLN                      39,82\nKarta płatnicza | **** **** vv"" 1234';
        const p = rozbierzParagon(ocr);
        expect(p.pozycje).toEqual([
            { nazwa: 'MLEKO UHT. 3,2% 1L', kwota: 6.98 },
            { nazwa: 'CHLEB ŻYTNI 500G', kwota: 4.99 },   // „-1,00” przeczytane jako „61,00” — rabat pominięty
            { nazwa: 'PAPIER TOAL. 8 ROLEK', kwota: 15.99 },
            { nazwa: 'JOGURT NATURALNY', kwota: 5.37 },
            { nazwa: 'PŁYN DO NACZYŃ 1L', kwota: 8.49 },
        ]);
        expect(p.suma).toBe(39.82);
    });

    it('znosi dwukropki i średniki z OCR przy ilości i kropkę po SUMA', () => {
        const p = rozbierzParagon('PARAGON FISKALNY.\nCHLEB ŻYTNI 500G      1:x4,99 4,99 C\nRabat            :     :         -1,00:\n'
            + 'PŁYN DO NACZYŃ 1L     1 x8,49..; 8,49 A\nSPRZEDAŻ OPODATKOWANA A_       8,49\nSUMA. PTU    1,98\nSUMA. PLN    12,48');
        expect(p.pozycje).toEqual([
            { nazwa: 'CHLEB ŻYTNI 500G', kwota: 3.99 },
            { nazwa: 'PŁYN DO NACZYŃ 1L', kwota: 8.49 },
        ]);
        expect(p.suma).toBe(12.48);
    });

    it('pusty tekst nie wywraca odczytu', () => {
        expect(rozbierzParagon('')).toEqual({ pozycje: [], suma: null, data: null });
    });
});

describe('podzialyZParagonu', () => {
    const pozycje = [
        { nazwa: 'Mleko', kwota: 6.98, kategoria: 'Jedzenie' },
        { nazwa: 'Chleb', kwota: 3.99, kategoria: 'Jedzenie' },
        { nazwa: 'Papier', kwota: 15.99, kategoria: 'Chemia' },
    ];

    it('skleja pozycje tej samej kategorii w jeden podział z dodatnią kwotą', () => {
        expect(podzialyZParagonu(pozycje, 'Zakupy')).toEqual([
            { category: 'Jedzenie', amount: 10.97, desc: 'Mleko, Chleb' },
            { category: 'Chemia', amount: 15.99, desc: 'Papier' },
        ]);
    });

    it('liczy w groszach, bez błędów zmiennoprzecinkowych', () => {
        const p = [{ nazwa: 'a', kwota: 0.1, kategoria: 'X' }, { nazwa: 'b', kwota: 0.2, kategoria: 'X' }];
        expect(podzialyZParagonu(p, 'Zakupy')[0].amount).toBe(0.3);
    });

    it('wszystko w kategorii sklepu = brak podziałów', () => {
        const p = pozycje.map(x => ({ ...x, kategoria: 'Zakupy' }));
        expect(podzialyZParagonu(p, 'Zakupy')).toEqual([]);
    });

    it('pomija pozycje bez kwoty i ucina opis do 255 znaków', () => {
        const dlugie = Array.from({ length: 40 }, (_, i) => ({ nazwa: `Pozycja numer ${i}`, kwota: 1, kategoria: 'X' }));
        const [podzial] = podzialyZParagonu([...dlugie, { nazwa: 'zero', kwota: 0, kategoria: 'Y' }], 'Zakupy');
        expect(podzial.desc.length).toBeLessThanOrEqual(255);
        expect(podzial.amount).toBe(40);
        expect(podzialyZParagonu([...dlugie, { nazwa: 'zero', kwota: 0, kategoria: 'Y' }], 'Zakupy')).toHaveLength(1);
    });
});

describe('pamięć kategorii pozycji', () => {
    it('klucz jak na serwerze: małe litery, pojedyncze spacje', () => {
        expect(kluczPozycji('  MLEKO   UHT 1L ')).toBe('mleko uht 1l');
        expect(kluczPozycji(null)).toBe('');
    });

    it('nadaje zapamiętaną kategorię tylko pozycjom bez wyboru i tylko istniejącą', () => {
        const pamiec = { 'mleko uht': 'Jedzenie', 'papier': 'Usunięta', 'chleb': 'Jedzenie' };
        const wynik = zastosujPamiec([
            { nazwa: 'MLEKO  UHT', kwota: 3, kategoria: '' },
            { nazwa: 'Papier', kwota: 5, kategoria: '' },
            { nazwa: 'Chleb', kwota: 4, kategoria: 'Pieczywo' },
        ], pamiec, ['Jedzenie', 'Pieczywo']);
        expect(wynik).toEqual([
            { nazwa: 'MLEKO  UHT', kwota: 3, kategoria: 'Jedzenie', zapamietana: true },
            { nazwa: 'Papier', kwota: 5, kategoria: '' },
            { nazwa: 'Chleb', kwota: 4, kategoria: 'Pieczywo' },
        ]);
    });

    it('do zapisu idą tylko pozycje z „zapamiętaj”; kategoria transakcji = zapomnij', () => {
        const kategorie = [{ id: 1, name: 'Jedzenie', type: 'expense' }, { id: 2, name: 'Pensja', type: 'income' }];
        expect(wpisyPamieci([
            { nazwa: 'Mleko', kategoria: 'Jedzenie', zapamietaj: true },
            { nazwa: 'Chleb', kategoria: 'Jedzenie' },
            { nazwa: 'Papier', kategoria: '', zapamietaj: true },
            { nazwa: 'Dziwne', kategoria: 'Pensja', zapamietaj: true },
            { nazwa: '  ', kategoria: 'Jedzenie', zapamietaj: true },
        ], kategorie)).toEqual([
            { name: 'Mleko', category_id: 1 },
            { name: 'Papier', category_id: null },
        ]);
    });
});

describe('zamalowanieProbki', () => {
    const linia = (text, y0) => ({ text, bbox: { y0, y1: y0 + 20 } });

    it('zamalowuje NIP nabywcy przed sumą i wszystko pod sumą, tekst bez tych linii', () => {
        const linie = [
            linia('PARAGON FISKALNY', 100),
            linia('N1P nabywcy 123-456-78-90', 130),
            linia('MLEKO 2 x3,49 6,98 C', 160),
            linia('SUMA PLN 6,98', 190),
            linia('Karta **** 1234', 220),
        ];
        expect(zamalowanieProbki(linie, 400)).toEqual({
            obszary: [{ y: 126, h: 28 }, { y: 214, h: 186 }],
            tekst: 'PARAGON FISKALNY\nMLEKO 2 x3,49 6,98 C\nSUMA PLN 6,98',
        });
    });

    it('łapie numer bez słowa NIP i nie rusza dat ani kwot', () => {
        const linie = [linia('2026-11-14 nr 123', 10), linia('779-10-11-327', 40), linia('SUMA 1,00', 70)];
        expect(zamalowanieProbki(linie, 100).obszary).toEqual([{ y: 36, h: 28 }, { y: 94, h: 6 }]);
    });

    it('bez sumy nie przygotowuje próbki', () => {
        expect(zamalowanieProbki([linia('MLEKO 6,98 C', 10)], 100)).toBeNull();
    });
});
