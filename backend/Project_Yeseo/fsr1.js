import five from "johnny-five";

const board = new five.Board();

board.on("ready", () => {
  console.log("Board is ready!");

  // A0에 연결된 FSR 센서
  const fsr = new five.Sensor({
    pin: "A2",
    freq: 20
  });

  fsr.on("data", function () {
    console.log("FSR Value:", this.value);
  });
});