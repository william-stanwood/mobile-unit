# Synthetic speech for the voice-command tests: espeak-ng, resampled to 8 kHz.
import subprocess, wave, io, numpy as np, sys
RATE = 8000
out = sys.argv[1]
rng = np.random.default_rng(7)
def say(text, speed, pitch, voice='en-us'):
    wav = subprocess.run(['espeak-ng', '-v', voice, '-s', str(speed), '-p', str(pitch), '--stdout', text], capture_output=True, check=True).stdout
    w = wave.open(io.BytesIO(wav)); sr = w.getframerate()
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    t = np.arange(0, len(x) / sr, 1 / RATE)
    return np.interp(t, np.arange(len(x)) / sr, x)
def pink(n):
    # 1/f noise, like distant traffic
    f = np.fft.rfft(rng.standard_normal(n)); k = np.arange(len(f)); k[0] = 1
    return np.fft.irfft(f / np.sqrt(k), n)
def save(name, x, snr=None):
    pad = 0.3 if snr is None else 0.8  # noise needs time for the background estimate to settle
    x = np.concatenate([np.zeros(int(RATE * pad)), x, np.zeros(int(RATE * 0.3))])
    if snr is not None:
        nz = pink(len(x)); sp = np.mean(x[x != 0] ** 2)
        x = x + nz * np.sqrt(sp / (np.mean(nz ** 2) * 10 ** (snr / 10)))
    x = x / max(1e-9, np.abs(x).max()) * 0.7
    with wave.open(f'{out}/{name}.wav', 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes((x * 32767).astype(np.int16).tobytes())
for cmd in ['flag', 'status', 'mute', 'speak']:
    for i, (sp, p) in enumerate([(150, 45), (165, 50), (180, 55)], 1):
        save(f'{cmd}-train{i}', say(cmd, sp, p))
    for i, (sp, p, snr) in enumerate([(140, 42, None), (175, 58, 20), (195, 48, 12)], 1):
        save(f'{cmd}-test{i}', say(cmd, sp, p), snr)
for word in ['hello', 'banana', 'seven', 'glasses', 'what time is it']:
    save('other-' + word.replace(' ', '-'), say(word, 165, 50), 20)
# Added later, at the end so the files above (and their noise) don't change:
# the fifth command, "recent" (what was that?).
for cmd in ['recent']:
    for i, (sp, p) in enumerate([(150, 45), (165, 50), (180, 55)], 1):
        save(f'{cmd}-train{i}', say(cmd, sp, p))
    for i, (sp, p, snr) in enumerate([(140, 42, None), (175, 58, 20), (195, 48, 12)], 1):
        save(f'{cmd}-test{i}', say(cmd, sp, p), snr)
