# Audio brief — Heavenascenders (`src/audio.js` only)

Top-down co-op browser shooter on sunny floating marble arenas; satirical, chaotic. All sound is synthesized with the Web Audio API in `src/audio.js` (plain ES module, no audio files, no dependencies). Read the current file first. `src/main.ts` calls it; another engineer is editing main.ts concurrently, so **edit only `src/audio.js`** and keep every existing export and `sfx.*` name/signature working (`initAudio`, `sfx`, `setMuted`, `isMuted`; `sfx.x(v)` where v is 0..1 loudness already attenuated by distance).

## Changes wanted
1. **Three music levels** via a new export `setMusicLevel(level)`:
   - `0` lobby/landing: the existing calm pad + harp (keep its character; the user likes it).
   - `1` mission: add a driving layer around 120 bpm — bass pulse, light percussion (kick/hat from noise + sine), a simple heroic arpeggio in the same key as the pad chords. Should feel upbeat-heavenly-march, not dark.
   - `2` extraction: more intense — faster or double-time hats, added snare/claps, higher arpeggio, rising tension.
   Level changes must crossfade smoothly (~1s), be safe to call before `initAudio()` (remember the level and apply on init), and schedule with `ctx.currentTime` look-ahead so timing stays tight; no drift, no stacking of duplicate schedulers when called repeatedly.
2. **Punchier, denser effects**: rifle `shot` gets a low thump/body and a sharper transient; `hit`, `boom`, `impact`, `thud`, `pop`, `charge` beefed up. Raise effects relative to music overall.
3. **Enemy voices** (new `sfx` entries, each `(v = 1)`): `giggle` (cherub idle/attack: high mischievous squeaky giggle), `squeal` (cherub death/punted), `hiss` (seraphim spitter firing), `roar` (golem charge start: big low growl), `step` (golem footfall), `hum` (weaver casting: eerie shimmering chord), plus `drink` (gulping, ~1.2s, for a healing flask) and `flaskDone` (bright refreshing chime).
4. **Voice cap**: limit simultaneous effect voices (e.g. ~24 nodes, and per-name rate limiting such as max one `giggle` per 80ms) so 16 cherubs or 4 rifles don't turn into mush or clip. Keep the master compressor.

## Verify
There is no audio device needed: write a small Node or headless-Chrome check (put it in `tools/test/audio-check.mjs`) that loads the module with an OfflineAudioContext or a stubbed AudioContext and calls every `sfx.*` function and `setMusicLevel(0/1/2)` repeatedly, asserting nothing throws and no NaN/negative values are passed to AudioParam methods. Headless Chrome is at /usr/bin/google-chrome and `playwright` is installed in the repo (see `tools/test/play.mjs` for launch args). Run `npx tsc --noEmit` at the end to make sure the project still typechecks.

Do not start other agents. When done or stuck, report with `hc send $PARENT '<short summary: new exports/sfx names, anything main.ts must call>'`.
