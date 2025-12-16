import five from "johnny-five";

const board = new five.Board();

board.on("ready", () => {
  console.log("Board ready!");

  const fsr = new five.Sensor({
    pin: "A0",
    freq: 20
  });

  const TOUCH_THRESHOLD = 50;
  const TAP_MIN_CHANGE = 20;
  const TAP_TIMEOUT = 150;
  const REQUIRED_TAPS = 5;
  const MAX_TAP_INTERVAL = 1000;

  const STROKE_START_THRESHOLD = 250;
  const STROKE_END_THRESHOLD = 150;
  const STROKE_MIN_DURATION = 250;
  const STROKE_FRAMES_REQUIRED = 6;

  const WINDOW_SIZE = 5; // median 계산용 최근 raw값 저장 크기
  let recentValues = []; // 최근 raw값 저장

  let lastValue = 0;
  let lastTapTime = 0;

  let tapCount = 0;
  let tapValues = [];

  let strokeMode = false;
  let strokeCandidateCount = 0;
  let strokeStartTime = 0;

  fsr.on("data", function () {
    let raw = this.value;
    const now = Date.now();

    // raw값을 최근값 창에 저장
    recentValues.push(raw);
    if (recentValues.length > WINDOW_SIZE) {
      recentValues.shift();
    }

    // 최근값들로 median 계산
    const sorted = [...recentValues].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const value = sorted[mid]; // 중앙값이 value

    // stroke 모드가 아니면 stroke 후보 프레임 세기
    if (!strokeMode) {
      if (value > STROKE_START_THRESHOLD) {
        strokeCandidateCount++;
      } else {
        strokeCandidateCount = 0;
      }

      if (strokeCandidateCount >= STROKE_FRAMES_REQUIRED) {
        strokeMode = true;
        strokeStartTime = now;
        strokeCandidateCount = 0;
      }
    }

    // stroke 중일 때 처리
    if (strokeMode) {
      if (value < STROKE_END_THRESHOLD) {
        const duration = now - strokeStartTime;

        if (duration >= STROKE_MIN_DURATION) {
          console.log(`\n[쓰다듬기 감지됨] ${duration}ms\n`);
        }

        strokeMode = false;
      }

      lastValue = value;
      return;
    }

    // 평소 잡음 제거
    if (value < TOUCH_THRESHOLD) {
      lastValue = value;
      return;
    }

    // 토닥 감지 (diff 기반)
    const diff = Math.abs(value - lastValue);
    lastValue = value;

    if (diff < TAP_MIN_CHANGE) return;
    if (now - lastTapTime < TAP_TIMEOUT) return;

    if (tapCount > 0 && now - lastTapTime > MAX_TAP_INTERVAL) {
      tapCount = 0;
      tapValues = [];
    }

    lastTapTime = now;
    tapCount++;
    tapValues.push(value);

    console.log(`토닥 (${tapCount}/5), 값=${value}`);

    if (tapCount < REQUIRED_TAPS) return;

    // 토닥 강도 판단 (중간값 기반 avg)
    const avg = tapValues.reduce((a, b) => a + b, 0) / tapValues.length;

    let intensity = "";
    if (avg < 500) intensity = "약한 토닥 👋";
    else intensity = "강한 토닥 🖐️";

    console.log(`\n[토닥 5회 감지됨] 강도=${intensity}\n`);

    tapCount = 0;
    tapValues = [];
  });
});