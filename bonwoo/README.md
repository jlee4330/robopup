# RoboPup Audio Showdown (chat_text.js)

An interactive romantic “showdown” where two players record short audio clips and let an OpenAI-powered RoboPup judge score each entry. The script captures microphone input, transcribes audio with Whisper, evaluates each round with a hidden dog persona, and reveals the persona plus a finale summary after all rounds finish.

## Prerequisites

- **Node.js 18+** (ESM modules and top-level `await` support)  
- **OpenAI API access** with a valid `OPENAI_API_KEY` in a local `.env` file  
- **SoX (Sound eXchange)** installed and available on your system `PATH`  
  - Windows: download the SoX binary and add the install directory to `PATH`  
  - macOS: `brew install sox`  
  - Linux: install via your package manager (e.g., `sudo apt install sox`)  
- **Microphone device configured**  
  - Windows users can set `WAVE_AUDIO_DEVICE` (numeric device ID) in `.env`  
  - macOS/Linux users should confirm the default recording device or adjust the SoX arguments as needed

Optional environment tweaks:

- `OPENAI_EVAL_MODEL` – override the model used for scoring (defaults to `gpt-4o-mini`)  
- `INPUT_SAMPLE_RATE_HZ` – change the capture sample rate (default `16000`)  
- `WAVE_AUDIO_DEVICE` – Windows-only override for the input device index

## Setup

```bash
npm install
```

Create a `.env` file alongside `chat_text.js` containing at least:

```
OPENAI_API_KEY=sk-...
```

## Usage

```bash
npm start
# or
node chat_text.js
```

1. On launch, RoboPup silently picks a random persona (kept secret until the finale).  
2. Enter the number of rounds. Each round records Person A then Person B.  
3. Press `Enter` to start recording, and `Enter` again to stop. SoX writes temp `.wav` files under your OS temp directory.  
4. The script transcribes and evaluates each entry, factoring in all previous rounds.  
5. After the last round, the persona and winner rationale are revealed in English.

## Notes & Troubleshooting

- If recording fails, double-check that SoX is installed and callable from the terminal.  
- When using external audio devices, make sure the OS default input matches your expectations or set the device ID via `.env`.  
- Network issues or invalid schema responses will print detailed errors; simply retry the affected round.  
- Temp audio files are deleted after each transcription, but if the process crashes you may need to clean the temp directory manually.

Enjoy deciphering RoboPup’s secret preferences as you play!*** End Patch

