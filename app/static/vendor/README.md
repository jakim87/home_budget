# Biblioteki zewnętrzne

Kopie plików, które wcześniej ładowały się z `cdn.jsdelivr.net` — trzymane tutaj, żeby przeglądarka
użytkownika nie wysyłała adresu IP do zewnętrznego dostawcy. Pliki bez zmian, wersja w nazwie.

| Plik | Źródło | Licencja |
| ---- | ------ | -------- |
| `chart-4.4.0.umd.min.js` | `chart.js@4.4.0/dist/chart.umd.min.js` | MIT |
| `driver-1.3.6.iife.js` | `driver.js@1.3.6/dist/driver.js.iife.js` | MIT |
| `driver-1.3.6.css` | `driver.js@1.3.6/dist/driver.css` | MIT |

Aktualizacja: pobierz nową wersję z npm/jsDelivr, zmień nazwę pliku i odwołanie w `app/templates/base.html`.

## Tesseract.js (odczyt paragonów, alfa)

Katalog `tesseract-7.0.0/` — OCR działający w przeglądarce telefonu. Ładowany dopiero po kliknięciu
„Paragon” (`25_paragon.js`), nie przy starcie aplikacji. Zdjęcie paragonu nie opuszcza urządzenia.

| Plik | Źródło | Licencja |
| ---- | ------ | -------- |
| `tesseract.min.js`, `worker.min.js` | `tesseract.js@7.0.0/dist/` | Apache-2.0 |
| `tesseract-core-simd-lstm.wasm.js` | `tesseract.js-core@7.0.0/` | Apache-2.0 |
| `pol.traineddata.gz` | `@tesseract.js-data/pol@1.0.0/4.0.0_best_int/` | Apache-2.0 |

Jest tylko wariant rdzenia z SIMD (każda przeglądarka od 2023 r.: Chrome 91+, Safari 16.4+) i tylko
model LSTM (`best_int` — mniejszy i dokładniejszy niż `fast` przy drukowanym tekście).
