// Ile odczyt paragonów trafia na oznaczonych plikach (z narzędzia „Oznacz elementy”, /?oznaczanie=1).
//
//   npm run zmierz-paragony -- <folder z plikami .json>
//
// Rozbiór tekstu liczy ten sam kod co telefon (app/static/js/25_paragon.js), na tekście,
// który OCR przeczytał przy oznaczaniu. Mierzy więc reguły rozbioru (pozycje, suma, data):
// zmiana w 25_paragon.js + ponowne uruchomienie = wynik przed/po na tym samym zestawie.
// Zmian w obróbce zdjęcia ten skrypt nie zmierzy — do tego trzeba ponownego OCR w przeglądarce.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const folder = process.argv[2];
if (!folder) {
    console.error('Użycie: npm run zmierz-paragony -- <folder z plikami .json>');
    process.exit(1);
}

// Moduły frontu to zwykłe skrypty przeglądarki (bez export) — wykonujemy je po kolei
// we wspólnym kontekście, jak przeglądarka (25_paragon.js bierze kolory z 04_helpers.js).
const js = vm.createContext({});
for (const modul of ['04_helpers.js', '25_paragon.js']) {
    vm.runInContext(readFileSync(new URL(`../app/static/js/${modul}`, import.meta.url), 'utf-8'), js);
}

const znak = v => (v == null ? '–' : v ? '✓' : '✗');
const razem = { trafione: 0, wszystkie: 0, nadmiarowe: 0, suma: [0, 0], data: [0, 0] };
const pliki = readdirSync(folder).filter(f => f.endsWith('.json')).sort();

for (const nazwa of pliki) {
    const plik = JSON.parse(readFileSync(join(folder, nazwa), 'utf-8'));
    const o = js.ocenOdczyt(plik.oznaczenia, js.rozbierzParagon(plik.tekst));
    const { trafione, wszystkie, nadmiarowe, chybione } = o.pozycje;
    console.log(`${nazwa}: pozycje ${trafione}/${wszystkie}${nadmiarowe ? ` (+${nadmiarowe} zbędne)` : ''}, suma ${znak(o.suma)}, data ${znak(o.data)}`);
    for (const r of chybione) {
        console.log(`   ✗ „${r.wartosc}” — OCR w tej ramce: „${js.tekstWRamce(plik.linie || [], r)}”`);
    }
    razem.trafione += trafione;
    razem.wszystkie += wszystkie;
    razem.nadmiarowe += nadmiarowe;
    for (const k of ['suma', 'data']) if (o[k] != null) { razem[k][0] += o[k]; razem[k][1]++; }
}

console.log(`\nRazem (${pliki.length} paragonów): pozycje ${razem.trafione}/${razem.wszystkie}`
    + ` (+${razem.nadmiarowe} zbędne), suma ${razem.suma[0]}/${razem.suma[1]}, data ${razem.data[0]}/${razem.data[1]}`);
