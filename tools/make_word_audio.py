"""Make one audio clip per sight word with ElevenLabs, saved in audio/words/.

Run by the "Make word audio" GitHub Actions workflow. The API key comes only from the
ELEVENLABS_API_KEY environment variable (a repository secret); it is never written anywhere.

    python tools/make_word_audio.py --set test            # the 40-word test set
    python tools/make_word_audio.py --set all             # all 260 words
    python tools/make_word_audio.py --set test --redo     # make every clip again
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORDS = os.path.join(ROOT, 'data', 'words.json')
OUT = os.path.join(ROOT, 'audio', 'words')
TEST_SIZE = 40

# What to send for words a voice would otherwise say wrongly.
SAY_AS = {
    'Mr': 'Mister',
    'Mrs': 'Missus',
    'lead': 'leed',  # taught as "lead the way", not the metal
}


def test_set(words):
    """Same choice as testSet() in js/app.js: 12 tricky words, then regular words from the 4 biggest patterns."""
    tricky = [w for w in words if w['group'] == 'tricky'][:12]
    by_pattern = {}
    order = []
    for w in words:
        if w['group'] == 'tricky':
            continue
        k = w.get('pattern') or 'other'
        if k not in by_pattern:
            by_pattern[k] = []
            order.append(k)
        by_pattern[k].append(w)
    # JS sort is stable: equal sizes keep first-seen order.
    groups = sorted((by_pattern[k] for k in order), key=lambda g: -len(g))
    regular = []
    i = 0
    while len(regular) < TEST_SIZE - len(tricky) and any(len(g) > i for g in groups):
        for g in groups[:4]:
            if len(g) > i and len(regular) < TEST_SIZE - len(tricky):
                regular.append(g[i])
        i += 1
    keep = {w['word'] for w in tricky + regular}
    return [w for w in words if w['word'] in keep]


def slug(word):
    return re.sub(r'[^a-z0-9]+', '-', word.lower()).strip('-')


def speak(word, voice, model, key):
    url = f'https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_64'
    body = json.dumps({
        'text': SAY_AS.get(word, word) + '.',
        'model_id': model,
        'voice_settings': {'stability': 0.7, 'similarity_boost': 0.75, 'style': 0.0, 'speed': 0.85},
    }).encode()
    req = urllib.request.Request(url, data=body, method='POST', headers={
        'xi-api-key': key, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg',
    })
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                return res.read()
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors='replace')[:300]
            if e.code in (429, 500, 502, 503) and attempt < 3:
                time.sleep(2 ** attempt * 3)
                continue
            sys.exit(f'ElevenLabs refused "{word}": HTTP {e.code} {detail}')
        except urllib.error.URLError as e:
            if attempt < 3:
                time.sleep(2 ** attempt * 3)
                continue
            sys.exit(f'Could not reach ElevenLabs: {e.reason}')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--set', choices=['test', 'all'], default='test')
    ap.add_argument('--voice', default='JBFqnCBsd6RMkjVDRZzb')  # George, a premade voice
    ap.add_argument('--model', default='eleven_multilingual_v2')
    ap.add_argument('--redo', action='store_true')
    ap.add_argument('--list', action='store_true', help='print the words and stop (no API calls)')
    args = ap.parse_args()

    with open(WORDS, encoding='utf-8') as f:
        words = json.load(f)
    chosen = test_set(words) if args.set == 'test' else words
    if args.list:
        print('\n'.join(w['word'] for w in chosen))
        return

    key = os.environ.get('ELEVENLABS_API_KEY', '').strip()
    if not key:
        sys.exit('ELEVENLABS_API_KEY is not set. Add it under the repository Settings, Secrets and variables, Actions.')

    os.makedirs(OUT, exist_ok=True)
    index_path = os.path.join(OUT, 'index.json')
    index = {}
    if os.path.exists(index_path):
        with open(index_path, encoding='utf-8') as f:
            index = json.load(f)

    made = 0
    for w in chosen:
        name = slug(w['word']) + '.mp3'
        path = os.path.join(OUT, name)
        if os.path.exists(path) and not args.redo and index.get(w['word']) == name:
            continue
        audio = speak(w['word'], args.voice, args.model, key)
        if not audio or len(audio) < 1000:
            sys.exit(f'ElevenLabs returned no audio for "{w["word"]}".')
        with open(path, 'wb') as f:
            f.write(audio)
        index[w['word']] = name
        made += 1
        print(f'made {w["word"]} -> {name} ({len(audio)} bytes)')
        time.sleep(0.4)

    with open(index_path, 'w', encoding='utf-8') as f:
        json.dump(dict(sorted(index.items(), key=lambda kv: kv[0].lower())), f, indent=1)
        f.write('\n')
    print(f'{made} clips made, {len(index)} in total.')


if __name__ == '__main__':
    main()
