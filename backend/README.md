# RoboPup Interaction Game (`one_player.js`)

Interactive single-player experience where you whisper sweet nothings to a robotic dog while touching physical sensors. RoboPup generates a persona (revealed upfront), listens to your audio, feels the sensor inputs, and scores each round according to its preferences.

## What Happens in the Game?

1. **Choose emotion analysis** – on launch, decide whether to run emo2vec.
   - If yes: scoring weights are Speech 40% + Emotion 20% + Touch 40%.
   - If no: Speech 50% + Touch 50%.
2. **Persona reveal** – an OpenAI call produces a RoboPup persona in English & Korean, including exactly two liked touch combos (sensor + tap/stroke) and four dislikes.
3. **Hardware ready** – Johnny-Five connects to your Arduino-compatible board, initializes a servo on pin 9 (robot ear), and sets up three FSR sensors on A0 (head), A1 (back), A2 (butt).
4. **Round flow (3 total)**
   - Press `Enter` to start recording; press again to stop (recording length is up to you).
   - While recording, sensor data is filtered, taps/strokes detected, and metrics stored per body zone. Preferred touches make the ear servo flap happily.
   - Audio is saved to a temp `.wav`, optionally analyzed by `emo2vec.py`, then transcribed with Whisper.
   - OpenAI evaluates using instructions tailored to the persona and your emotion preference, returning score, reason, and coaching in both English and Korean.
   - Results show: score, reason (EN/KR), coaching (EN/KR), and emotion summary if used. Score magnitude also makes the ear servo flap faster.
5. **Final summary** – after three rounds, the CLI prints rounds played, average/best/worst scores, and a quick verdict message.

## Key Components (`one_player.js`)

- **Persona generation**: `generatePersona()` calls OpenAI with a strict JSON schema (name, personality_en/ko, preferences).
- **Preference loading**: `loadPreferencesFromPersona()` maps liked touch combos into the servo reaction logic.
- **Recording pipeline**: `captureAudioWithSensors()` manages SoX recording via Enter key, collects sensor metrics, then prints a bilingual summary.
- **Emotion analysis**: `analyzeEmotion()` shells out to `emo2vec.py` (optional, based on user choice).
- **Transcription**: `transcribeAudio()` uses Whisper (`whisper-1`) to turn audio into text.
- **Evaluation**:
  - `buildBaseInstructions()` creates persona-specific scoring instructions with correct weights (4:2:4 or 5:5).
  - `evaluateRound()` sends transcript, optional emotion summary, sensor JSON, and history to OpenAI; receives JSON response with score/reason/coaching.
  - `displayResult()` prints output in English/Korean and triggers ear servo reactions for liked touches or high scores.

## Hardware & Requirements

- **Node.js 18+** (ESM + top-level `await`)
- **OpenAI API** (`OPENAI_API_KEY` in `.env`)
- **SoX** installed and on `PATH` (Win/Mac/Linux)
- **Arduino-compatible board** reachable via Johnny-Five
  - Default Windows port: `COM7` (change in `one_player.js` if needed)
  - FSR sensors wired to A0/A1/A2; servo on pin 9
- Optional `.env` overrides:
  - `OPENAI_EVAL_MODEL` (defaults to `gpt-4o-mini`)
  - `INPUT_SAMPLE_RATE_HZ` (default `16000`)
  - `WAVE_AUDIO_DEVICE` (Windows waveaudio device index)

## Setup

```bash
npm install
```

Create `.env` next to `one_player.js`:

```
OPENAI_API_KEY=sk-...
```

## Run

```bash
node one_player.js
```

Follow the CLI prompts to choose emotion analysis, interact for three rounds, and review RoboPup's feedback.

---

## 한국어 요약

### 1. 게임 플레이 흐름

- 실행 후 감정 분석 사용 여부를 Y/N으로 선택해 평가 모달리티 비중(40·20·40 또는 50·0·50)을 결정합니다.
- OpenAI가 생성한 로보펍 페르소나를 즉시 공개해 이름·성격(영/한), 좋아하는 터치 두 가지, 싫어하는 터치 네 가지를 확인합니다.
- 라운드마다 Enter로 녹음을 시작하고, 센서 창이 열려 실시간으로 터치 이벤트를 감지하며, 다시 Enter를 누르면 녹음·센서 캡처가 종료됩니다.
- (옵션) emo2vec로 음성 감정을 요약하고 Whisper로 전사한 후, 센서 요약과 함께 LLM에 보내 가중치에 맞춰 점수·이유·코칭(영/한)을 받습니다.
- 결과 화면에서 라운드별 점수, 이유, 감정 요약(사용 시), 코칭, 그리고 좋아하는 터치에 성공했을 때 귀 서보가 반응하고, 세 라운드 종료 후 평균·최고·최저 점수를 요약합니다.

### 2. 코드·파이프라인 작동 방식

- `main()` 시작 시 환경 변수·보드 초기화 → emo2vec 사용 여부 입력 → `generatePersona()`로 페르소나 JSON 생성 및 `displayPersona()`로 콘솔 출력 → `loadPreferencesFromPersona()`로 서보 선호도 세팅.
- Johnny-Five 보드 준비 시 귀 서보와 아날로그 센서 3개(head/back/butt)를 등록하고, 각 센서는 중앙값 필터로 잡음을 줄이면서 토닥/쓰다듬기를 감지해 라운드별 `metrics`를 갱신하고, 선호하는 터치면 `reactPreferredTouch()`로 귀를 흔듭니다.
- `captureAudioWithSensors()`가 Enter 기반 SoX 녹음을 제어하며 센서 윈도우를 열고, 종료 시 `printSummary()`로 센서 결과를 요약합니다.
- 라운드마다 emo2vec를 선택적으로 실행해 감정 요약을 생성하고 Whisper로 전사한 뒤 임시 WAV를 삭제합니다.
- `buildBaseInstructions()`가 emo2vec 옵션에 맞는 가중치 지침을 만들어 LLM 시스템 메시지로 제공하고, `evaluateRound()`가 이전 히스토리·전사·감정(옵션)·센서 JSON을 묶어 평가 JSON을 수신해 저장합니다.
- `displayResult()`가 점수·이유·코칭을 양언어로 출력하고 점수 배열을 업데이트하여 `reactToScore()`로 귀 서보 속도를 점수에 맞게 조절하며, 최종적으로 평균/최고/최저 점수를 요약하고 세션을 종료합니다.
