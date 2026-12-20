# شات بالصوت — messages over sound

A chat page where the message leaves the phone as sound and the other phone hears it.
No server, no install, no dependencies: open the page, allow the mic, type, send.

## Files

- `index.html` — the page (Arabic, RTL, mobile first)
- `style.css` — styling
- `tones.js` — the tones, the frame layout and the encoder (`encode(text, sampleRate) -> Float32Array`)
- `codec.js` — the receiver (`decode`, `probe`, `findStart`) plus re-exports of the encoder
- `ui.js` — bubbles, notes, progress bar
- `mic.js` — mic capture into a rolling buffer (AudioWorklet, falls back to ScriptProcessor)
- `app.js` — wiring: send, receive loop, progress, errors
- `codec-test.mjs` — Node round-trip test

## How the audio works

16 tones from 1000 Hz to 2500 Hz, 100 Hz apart, one tone every 30 ms, 4 bits per tone,
about 133 bits per second. A message is: 12 symbols alternating between the lowest and the
highest tone (the preamble, so the receiver can find the start in room noise), then a length
byte, the UTF-8 text, and a CRC-16. A burst that fails the CRC is never shown; the page says
it refused one instead. Symbol timing is re-centred every 16 symbols so two devices with
slightly different audio clocks do not drift apart.

Cost: a short message is about 1 second of sound, 90 Arabic characters about 6 seconds,
the maximum 180 bytes about 11 seconds.

## Run it

Static files only. Any static host works, and the mic needs https (or localhost):

    python3 -m http.server 8123

then open http://localhost:8123/ .

## Test the codec

    node codec-test.mjs

192 encode/decode cases: 16 messages (Arabic, emoji, punctuation, newlines, maximum length)
x 6 impairments (clean, 20 dB noise, 10 dB noise, band-limited 300 Hz–6 kHz, 0.3% clock
drift, 0.6% clock drift) x 2 sample rates (44100, 48000). It also checks that wiped-out
bursts are rejected rather than shown wrong, that two bursts in a row come out in order,
and that the progress probe reports partial frames while they arrive.

## What is proven and what is not

Proven: the codec round-trips on synthetic audio including noise, band-limiting and clock
drift; the page runs in Chrome with the real capture path (AudioWorklet), decodes a burst
pushed through the mic buffer, refuses a damaged one, plays a send with live progress, and
recognises its own message coming back.

Not proven: real air between two phones — speaker volume, room echo, distance, and whether
the phone hears itself well enough. That needs the two-device test.
