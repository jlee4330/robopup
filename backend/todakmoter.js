import five from "johnny-five";

const board = new five.Board();

board.on("ready", () => {
  console.log("Board ready!");

  const leftEar = new five.Servo({
    pin: 9,
    range: [0, 180],
    startAt: 90
  });

  // 강아지의 선호도 (라운드마다 바꿀 수 있음)
  // 순서: 약한토닥 → 쓰다듬기 → 강한토닥
  const preference = ["weak", "stroke", "strong"];

  function reactWeakTap() {
    // 귀 팔락팔락
    leftEar.to(70, 150);
    setTimeout(() => leftEar.to(110, 150), 150);
    setTimeout(() => leftEar.to(70, 150), 300);
    setTimeout(() => leftEar.to(90, 150), 450);
  }

  function reactStroke() {
    // 귀 위로 올리기
    leftEar.to(40, 300);
  }

  function reactStrongTap() {
    // 귀 아래로 내리기
    leftEar.to(140, 300);
  }

  // 강아지가 실제로 좋아하는지 확인
  function isPreferred(type) {
    return preference.includes(type);
  }

  // 센서 (FSR)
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

  const WINDOW_SIZE = 5;
  let recentValues = [];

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

    recentValues.push(raw);
    if (recentValues.length > WINDOW_SIZE) {
      recentValues.shift();
    }

    const sorted = [...recentValues].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const value = sorted[mid];

    // ---- 쓰다듬기(stroke) 감지 ----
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

    if (strokeMode) {
      if (value < STROKE_END_THRESHOLD) {
        const duration = now - strokeStartTime;

        if (duration >= STROKE_MIN_DURATION) {
          console.log("\n[쓰다듬기 감지됨]\n");

          if (isPreferred("stroke")) {
            reactStroke();
          }
        }

        strokeMode = false;
      }
      lastValue = value;
      return;
    }

    // ---- 토닥 (tap) 감지 ----
    if (value < TOUCH_THRESHOLD) {
      lastValue = value;
      return;
    }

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

    const avg = tapValues.reduce((a, b) => a + b, 0) / tapValues.length;

    let type = "";
    if (avg < 500) type = "weak";
    else type = "strong";

    console.log(`\n[토닥 5회 감지됨] 강도=${type}\n`);

    if (isPreferred(type)) {
      if (type === "weak") reactWeakTap();
      if (type === "strong") reactStrongTap();
    }

    tapCount = 0;
    tapValues = [];
  });
});