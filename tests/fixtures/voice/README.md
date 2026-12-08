# Synthetic voice commands

Made with `espeak-ng` by `make.py` (8 kHz mono WAV), so no real person's voice is in the repository.

- `<command>-train1..3.wav`: clean, three speeds and pitches. Used as training recordings.
- `<command>-test1..3.wav`: other speeds and pitches; `test2` has traffic-like pink noise at 20 dB SNR, `test3` at 12 dB.
- `other-*.wav`: words that aren't commands, with noise. They must not trigger anything.

Rebuild: `python3 tests/fixtures/voice/make.py tests/fixtures/voice` (needs `espeak-ng` and NumPy).
