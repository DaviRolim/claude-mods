# Synthesizes momentum's chimes as 16-bit mono WAVs.
# Run from the repository root: python3 scripts/make-momentum-sounds.py momentum/sounds
import math, struct, sys, wave, random

RATE = 44100
random.seed(7)

def hz(note):
    names = {'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
    n = names[note[0]] + (1 if '#' in note else 0)
    octave = int(note[-1])
    return 440 * 2 ** ((n - 9) / 12 + (octave - 4))

def buf(seconds):
    return [0.0] * int(RATE * seconds)

def bell(out, start, freq, decay, gain, partials=((1, 1), (2, .45), (3, .18), (4.2, .08))):
    s0 = int(start * RATE)
    length = int(min(decay * 6, len(out) / RATE - start) * RATE)
    for i in range(length):
        t = i / RATE
        attack = min(1, t / .006)
        v = sum(a * math.sin(2 * math.pi * freq * m * t) * math.exp(-t * m ** .5 / decay) for m, a in partials)
        out[s0 + i] += gain * attack * v

def glide(out, start, dur, f0, f1, gain):
    s0 = int(start * RATE); phase = 0
    for i in range(int(dur * RATE)):
        x = i / (dur * RATE)
        f = f0 * (f1 / f0) ** (x ** .7)
        phase += 2 * math.pi * f / RATE
        env = math.sin(math.pi * x) ** 2
        out[s0 + i] += gain * env * (math.sin(phase) + .3 * math.sin(2 * phase))

def pad(out, start, dur, freqs, gain):
    s0 = int(start * RATE)
    for i in range(int(dur * RATE)):
        t = i / RATE; x = t / dur
        env = math.sin(math.pi * min(1, x * 1.6)) ** 2 if x < .3 else math.exp(-(x - .3) * 4) * math.sin(math.pi * .48) ** 2
        v = sum(math.sin(2 * math.pi * f * t) + math.sin(2 * math.pi * f * 1.003 * t) for f in freqs)
        out[s0 + i] += gain * env * v / len(freqs)

def echo(out, delay=.11, feedback=.32, mix=.35):
    d = int(delay * RATE); wet = out[:]
    for i in range(d, len(wet)):
        wet[i] += wet[i - d] * feedback
    return [a * (1 - mix) + b * mix for a, b in zip(out, wet)]

def save(out, path, peak=.55):
    top = max(abs(v) for v in out) or 1
    n = len(out); fade = int(.08 * RATE)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        frames = bytearray()
        for i, v in enumerate(out):
            if i > n - fade:
                v *= (n - i) / fade
            frames += struct.pack('<h', int(max(-1, min(1, v / top * peak)) * 32767))
        w.writeframes(bytes(frames))

def levelup():
    out = buf(1.6)
    for k, note in enumerate(['G4', 'C5', 'E5', 'G5']):
        bell(out, .0 + k * .085, hz(note), .22, .5)
    bell(out, .36, hz('C6'), .55, .55)
    bell(out, .36, hz('E6'), .5, .25)
    return echo(out)

def cosmic():
    out = buf(2.6)
    pad(out, 0, 2.4, [hz('C3'), hz('G3'), hz('E4')], .5)
    for k, note in enumerate(['C5', 'G5', 'C6', 'E6', 'G6']):
        bell(out, .12 + k * .09, hz(note), .3, .38)
    bell(out, .6, hz('C7'), .7, .22)
    for k in range(7):
        bell(out, .7 + k * .11 + random.random() * .04, hz(random.choice(['E7', 'G7', 'C7', 'D7'])), .12, .07)
    return echo(out, .14, .38, .4)

def roll():
    out = buf(1.0)
    glide(out, 0, .28, 330, 1320, .35)
    bell(out, .22, hz('E6'), .16, .45)
    bell(out, .31, hz('B6'), .22, .4)
    return echo(out, .09, .28, .3)

out = sys.argv[1]
save(levelup(), f'{out}/level-up.wav')
save(cosmic(), f'{out}/level-up-cosmic.wav')
save(roll(), f'{out}/roll.wav', peak=.45)
