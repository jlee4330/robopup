import five from "johnny-five";

const board = new five.Board();

board.on("ready", () => {
  console.log("Board ready!");

  // 서보 2개 생성
  const servo1 = new five.Servo({
    pin: 9,
    range: [0, 180],
    startAt: 110,
  });

  const servo2 = new five.Servo({
    pin: 10,
    range: [0, 180],
    startAt: 110,
  });

  console.log("Servo1 & Servo2 initialized.");

  // // ======= 귀 파닥파닥(60점 이상) =======
  const center = 110;
  const amplitude = 30;
  const moveTime = 200;
  const intervalTime = 400;

  let flapUp = true; // true = 귀 올라가는 상태, false = 내려가는 상태

  console.log("60-100점");

  const flapInterval = setInterval(() => {
    let targetLeft;
    let targetRight;

    if (flapUp) {
      // 올라가는 동작
      targetLeft = center + amplitude; // 110 → 140
      targetRight = center - amplitude; // 110 → 80 (반대로!)
    } else {
      // 내려가는 동작
      targetLeft = center - amplitude; // 110 → 80
      targetRight = center + amplitude; // 110 → 140 (반대로!)
    }

    servo1.to(targetLeft, moveTime); // 왼쪽 귀
    servo2.to(targetRight, moveTime);// 오른쪽 귀

    flapUp = !flapUp;  // 방향 전환

  }, intervalTime);

  // ===== 30점이하 =====
  // console.log("0-30점");
  // servo1.stop();
  // servo2.stop();
  // servo1.to(140, 300);
  // servo2.to(80, 300);

  // ===== 30-60점 =====
  // console.log("30-60점");
  // servo1.stop();
  // servo2.stop();
  // servo1.to(80, 300);
  // servo2.to(140, 300);
});
