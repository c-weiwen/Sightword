#!/usr/bin/env python3
"""Build data/words.json from data/words.txt and check every entry.

Run: python3 tools/build_words.py
Fails (exit 1) if any word's letter groups don't spell the word, a sound code
is unknown, or the sentence doesn't contain the word.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 44 sounds of Singapore English (non-rhotic), with IPA for the voice engine
# and an example word for the parent screen.
SOUNDS = [
    # consonants
    ("s", "s", "sun"), ("z", "z", "zip"), ("t", "t", "tap"), ("d", "d", "dog"),
    ("p", "p", "pig"), ("b", "b", "bat"), ("k", "k", "cat"), ("g", "ɡ", "go"),
    ("m", "m", "man"), ("n", "n", "net"), ("ng", "ŋ", "ring"), ("f", "f", "fan"),
    ("v", "v", "van"), ("th", "θ", "thin"), ("dh", "ð", "this"), ("sh", "ʃ", "ship"),
    ("zh", "ʒ", "treasure"), ("ch", "tʃ", "chin"), ("j", "dʒ", "jam"), ("h", "h", "hat"),
    ("l", "l", "leg"), ("r", "r", "red"), ("w", "w", "wet"), ("y", "j", "yes"),
    # short vowels
    ("a", "æ", "cat"), ("e", "e", "bed"), ("i", "ɪ", "pin"), ("o", "ɒ", "hot"),
    ("u", "ʌ", "cup"), ("uu", "ʊ", "book"),
    # long vowels and others
    ("ai", "eɪ", "rain"), ("ee", "iː", "see"), ("igh", "aɪ", "night"), ("oa", "əʊ", "boat"),
    ("oo", "uː", "moon"), ("ar", "ɑː", "car"), ("or", "ɔː", "fork"), ("ur", "ɜː", "fur"),
    ("ow", "aʊ", "cow"), ("oi", "ɔɪ", "coin"), ("ear", "ɪə", "ear"), ("air", "eə", "hair"),
    ("ure", "ʊə", "pure"), ("ə", "ə", "the a in about"),
]
CODES = {c for c, _, _ in SOUNDS}
SILENT = {"^", "_"}
VOWELS = {"a", "e", "i", "o", "u", "uu", "ai", "ee", "igh", "oa", "oo", "ar", "or",
          "ur", "ow", "oi", "ear", "air", "ure"}


def key_pattern(graphemes):
    """Pick the spelling pattern a regular word is grouped by."""
    for g in graphemes:
        if g["split"]:
            return f"{g['letters']}-e /{g['sounds'][0]}/"
    # vowel spellings, ignoring weak "uh" syllables and a word-final y saying "ee"
    cands = [
        g for i, g in enumerate(graphemes)
        if any(s in VOWELS for s in g["sounds"])
        and not (i == len(graphemes) - 1 and g["letters"] == "y" and g["sounds"] == ["ee"])
    ]
    multi = [g for g in cands if len(g["letters"]) > 1]
    pick = (multi or cands or [None])[0]
    if pick is None:
        return "other"
    return f"{pick['letters']} /{'+'.join(pick['sounds'])}/"


def parse_line(line, errors):
    word, gstr, sentence = (part.strip() for part in line.split("|"))
    graphemes = []
    for token in gstr.split():
        heart = token.startswith("*")
        token = token.lstrip("*")
        letters, _, sound = token.partition(":")
        if not letters or not sound:
            errors.append(f"{word}: bad token '{token}'")
            continue
        if sound in SILENT:
            sounds = []
        else:
            sounds = sound.split("+")
            for s in sounds:
                if s not in CODES:
                    errors.append(f"{word}: unknown sound '{s}'")
        graphemes.append({
            "letters": letters,
            "sounds": sounds,
            "heart": heart,
            "silent": sound == "_",
            "splitPartner": sound == "^",
            "split": False,
        })
    # mark the vowel that a split-digraph "e" works with
    for i, g in enumerate(graphemes):
        if g["splitPartner"]:
            for j in range(i - 1, -1, -1):
                if graphemes[j]["letters"] in ("a", "e", "i", "o", "u"):
                    graphemes[j]["split"] = True
                    break
            else:
                errors.append(f"{word}: '^' with no vowel before it")
    spelled = "".join(g["letters"] for g in graphemes)
    if spelled.lower() != word.lower():
        errors.append(f"{word}: letter groups spell '{spelled}'")
    if not re.search(rf"\b{re.escape(word)}\b", sentence, re.IGNORECASE):
        errors.append(f"{word}: sentence does not contain the word")
    tricky = any(g["heart"] for g in graphemes)
    return {
        "word": word,
        "group": "tricky" if tricky else "regular",
        "pattern": None if tricky else key_pattern(graphemes),
        "soundCount": sum(len(g["sounds"]) for g in graphemes),
        "graphemes": graphemes,
        "sentence": sentence,
        "approved": False,
    }


def main():
    errors = []
    words = []
    for raw in (ROOT / "data" / "words.txt").read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        words.append(parse_line(line, errors))
    seen = set()
    for w in words:
        if w["word"].lower() in seen:
            errors.append(f"{w['word']}: duplicate")
        seen.add(w["word"].lower())
    if errors:
        print("\n".join(errors))
        sys.exit(1)
    sounds = [{"code": c, "ipa": ipa, "example": ex} for c, ipa, ex in SOUNDS]
    (ROOT / "data" / "sounds.json").write_text(
        json.dumps(sounds, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (ROOT / "data" / "words.json").write_text(
        json.dumps(words, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tricky = sum(w["group"] == "tricky" for w in words)
    print(f"{len(words)} words: {tricky} tricky, {len(words) - tricky} regular; {len(sounds)} sounds")


if __name__ == "__main__":
    main()
