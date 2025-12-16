const http = require("http");
const socketio = require("socket.io");

const server = http.createServer();
const io = socketio(server, {
  cors: {
    origin: ["http://localhost:3000", "null"],
    methods: ["GET", "POST"],
  },
});

io.on("connection", (socket) => {
  console.log("새 연결");

  // [서버 -> 프론트엔드] 3초마다 모든 클라이언트에게 시간 푸시
  const pushInterval = setInterval(() => {
    const timestamp = new Date().toLocaleTimeString("ko-KR");
    io.emit("server_time", `[서버 시간 푸시] ${timestamp}`);
  }, 3000);

  // [프론트엔드 -> 서버] 메시지 수신 및 브로드캐스팅
  socket.on("message", (data) => {
    console.log("수신:", data);
    io.emit("message", data);
  });

  // 연결 해제 시 인터벌 정리
  socket.on("disconnect", () => {
    clearInterval(pushInterval);
    console.log("연결 해제");
  });
});

const PORT = 8080;
server.listen(PORT, () => {
  console.log(`서버 실행: http://localhost:${PORT}`);
});
