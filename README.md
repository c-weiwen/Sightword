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
