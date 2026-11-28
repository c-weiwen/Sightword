# Sightword

A home-screen web app that helps an 8-year-old with dyslexia learn sight words, following the dyslexia section of the "Sight Word Mastery" program.

## Word data

- `data/words.txt` is the source: one word per line with its letter groups, sounds and practice sentence.
- `data/sounds.json` lists the 44 sounds of Singapore English used in the breakdowns.
- `data/words.json` is generated. Rebuild and check it with:

```
python3 tools/build_words.py
```

The script fails if a word's letter groups don't spell the word, a sound code is unknown, or a sentence doesn't use its word.

- `review/index.html` is a review page that shows every word's breakdown. Serve it next to a copy of `words.json`.

## The app

Plain HTML, CSS and JavaScript with no build step. Open `index.html` through any web server, for example:

```
python3 -m http.server 8000
```

- `index.html`, `css/app.css`, `js/app.js`: the app. Screens: first-run setup (parent PIN, child's name), child home, letter style choice, PIN screen, parent area.
- `js/db.js`: on-device storage (IndexedDB). Nothing is sent online.
- `js/speech.js`: spoken instructions with the device voice, until recorded Singapore English clips arrive.
- `sw.js`: offline support. **Bump `VERSION` in `sw.js` whenever any cached file changes**, or installed copies keep the old version.
- `fonts/`: Andika and OpenDyslexic, both under the SIL Open Font License (licences included).

### Hosting

GitHub Pages, from the root of `main`: Settings, Pages, "Deploy from a branch", `main`, `/ (root)`.
