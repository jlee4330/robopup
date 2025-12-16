import five from "johnny-five";

const board = new five.Board();

board.on("ready", () => {
  console.log("Board ready!");

  const servo = new five.Servo({
    pin: 10,
    range: [0, 180],
    startAt: 90
  });

  console.log("Starting sweep...");
  servo.sweep();     // 0 ↔ 180 자동 반복
});