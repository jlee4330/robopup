import five from "johnny-five";

const board = new five.Board();

function createSensor(pin, name) {
    const sensor = new five.Sensor({ pin, freq: 20 });

    // 토닥관련 파라미터
    const TOUCH_THRESHOLD = 150; // 센서 값이 50 미만이면 잡음(noise) 또는 터치가 없는 상태로 간주 <<<<<<<
    const TAP_MIN_CHANGE = 20; // 이전 값과의 차이가 20 이상이어야 "토닥 1회"로 인정됨
    const TAP_TIMEOUT = 150; // 150ms 안에 들어온 연속 입력은 중복 처리로 보고 무시
    const REQUIRED_TAPS = 5; // 총 5번 연속 토닥해야 실제 이벤트로 인정
    const MAX_TAP_INTERVAL = 1000; // 마지막 토닥 이후 1초가 지나면 tapCount 초기화

    // 쓰다듬기 관련 파라미터
    const STROKE_START_THRESHOLD = 250; // 이 이상이면 쓰다듬기 시작 '후보'로 판단
    const STROKE_END_THRESHOLD = 150; // 이 아래로 내려오면 쓰다듬기 종료
    const STROKE_MIN_DURATION = 500; // 최소 250ms 이상 지속되어야 쓰다듬기로 인식 <<<<<
    const STROKE_FRAMES_REQUIRED = 6; // 6프레임(120ms) 연속으로 threshold 이상이면 쓰다듬기 시작

    // 센서 값을 안정화 위한 median 필터
    const WINDOW_SIZE = 5; // 최근 5개의 raw값을 저장하여 중앙값(median)을 계산
    let recentValues = []; // median 계산용

    // 센서 상태 추적 변수들
    let lastValue = 0; // 이전 프레임 값 (diff 계산용)
    let lastTapTime = 0; // 마지막 토닥이 발생한 시간

    let tapCount = 0; // 현재까지 감지된 토닥 횟수 (0~5)
    let tapValues = []; // 5회 동안의 값 저장 → 강도 계산용

    let strokeMode = false; // 현재 쓰다듬기 감지 중인지 여부
    let strokeCandidateCount = 0; // 쓰다듬기 카운트
    let strokeStartTime = 0; // stroke 시작한 시점

    // 센서에서 새로운 값이 들어올 때마다 실행
    sensor.on("data", function () {
      let raw = this.value; // 실제값
      const now = Date.now();

      // === median 필터 ===
      recentValues.push(raw);
      if (recentValues.length > WINDOW_SIZE) recentValues.shift();

      const sorted = [...recentValues].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const value = sorted[mid];

      // === 쓰다듬기 감지 ===
      if (!strokeMode) {
        if (value > STROKE_START_THRESHOLD) strokeCandidateCount++;
        else strokeCandidateCount = 0;

        if (strokeCandidateCount >= STROKE_FRAMES_REQUIRED) {
          strokeMode = true;
          strokeStartTime = now;
          strokeCandidateCount = 0;
        }
      }

      // === 쓰다듬기로 인식되면 ===
      if (strokeMode) {
        if (value < STROKE_END_THRESHOLD) {
          const duration = now - strokeStartTime;
          if (duration >= STROKE_MIN_DURATION) {
            console.log(`\n[${name}] 쓰다듬기 감지됨 (${duration}ms)\n`); // 부위 + 쓰다듬기 출력
          }
          strokeMode = false; // 다시 초기화
        }
        lastValue = value;
        return;
      }

      // 노이즈제거
      if (value < TOUCH_THRESHOLD) {
        lastValue = value;
        return;
      }

      // === 토닥 detection ===
      const diff = Math.abs(value - lastValue); // 변화량
      lastValue = value;

      if (diff < TAP_MIN_CHANGE) return; // min change보다 변화량이 작으면 스킵
      if (now - lastTapTime < TAP_TIMEOUT) return; // 한번 두드려도 센서값이 4번정도 튀는거 잡음

      // 토닥 속도가 너무 느리면 초기화
      if (tapCount > 0 && now - lastTapTime > MAX_TAP_INTERVAL) {
        tapCount = 0;
        tapValues = [];
      }

      // 나머지는 토닥으로 인정
      lastTapTime = now;
      tapCount++;
      tapValues.push(value);

      console.log(`[${name}] 토닥 (${tapCount}/5), 값=${value}`); // 토닥 1회 출력

      if (tapCount < REQUIRED_TAPS) return; // 5회보다 적으면 인정 안함

      // 토닥 5번완성 -> 평균값으로 강도 출력, 구분
      const avg = tapValues.reduce((a, b) => a + b, 0) / tapValues.length;
      const intensity = avg < 500 ? "약한 토닥" : "강한 토닥";

      console.log(`\n[${name}] 토닥 5회 감지됨 → ${intensity}\n`);

      tapCount = 0;
      tapValues = [];
    });
}

board.on("ready", () => {
  console.log("Board ready!");

  // 센서 3개 생성
  createSensor("A0", "head");  
  createSensor("A1", "back");
  createSensor("A2", "butt");
});