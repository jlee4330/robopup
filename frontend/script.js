const screen = document.getElementById("screen");
const head = document.getElementById("head");
const back = document.getElementById("back");
const hip = document.getElementById("hip");
const talk = document.getElementById("talk");
const persona = document.getElementById("persona");
const persona_content = document.getElementById("persona-content");
const dog = document.getElementById("dog");
const dog_talk = document.getElementById("dog-talk");
const dog_image = document.getElementById("dog-image");
const bar_guage = document.getElementById("bar-guage");
const bar = document.getElementById("bar");

const SOCKET_SERVER_URL = "http://localhost:3000";
const socket = io(SOCKET_SERVER_URL);

// 강아지 보이스용 TTS 함수 – 항상 영어(en-US)로 말함
function speakDog(text) {
  if (!("speechSynthesis" in window)) {
    console.warn("Speech Synthesis not supported in this browser.");
    return;
  }
  if (!text || !text.trim()) return;

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "en-US";

  // 강아지 느낌을 위해 살짝 빠르고 높게
  utter.rate = 1.1;
  utter.pitch = 1.3;

  const voices = window.speechSynthesis.getVoices();
  const candidateVoices = voices.filter((v) => v.lang === "en-US");
  if (candidateVoices.length > 0) {
    utter.voice = candidateVoices[0];
  }

  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

// 일부 브라우저에서 getVoices가 비어있는 이슈 대응
if ("speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
  };
}

socket.on("persona", (msg) => {
  persona.classList.remove("hidden");
  typeWriter(persona_content, msg);
  typeWriter(talk, "(Round 1/3) Press Enter to interact with the cyber dog.");
  dog_image.src = "assets/smile.gif";
});

socket.on("tap", (msg) => {
  if (msg === "A0") createFeedbackEffect(head, "TAP");
  else if (msg === "A1") createFeedbackEffect(back, "TAP");
  else if (msg === "A2") createFeedbackEffect(hip, "TAP");
});

socket.on("pat", (msg) => {
  if (msg === "A0") createFeedbackEffect(head, "PAT");
  else if (msg === "A1") createFeedbackEffect(back, "PAT");
  else if (msg === "A2") createFeedbackEffect(hip, "PAT");
});

socket.on("round-end", (msg) => {
  dog_image.src = "assets/smile.gif";
  bar.classList.remove("hidden");
  dog_talk.classList.remove("hidden");

  // 서버에서 문자열을 보내든 객체를 보내든 둘 다 처리
  const parsed = typeof msg === "string" ? JSON.parse(msg) : msg;

  const r = parseInt(parsed.round) + 1;
  const score = parseInt(parsed.score);
  bar_guage.style.height = score + "%";

  // 영어 코칭 텍스트만 사용
  const coachingEn = parsed.coaching_en || "";

  if (r < 4) {
    typeWriter(
      talk,
      `(Round ${r}/3) Press Enter to interact with the cyber dog.`
    );
    typeWriter(dog_talk, coachingEn);

    // 강아지가 영어로 코칭 말하기
    speakDog(coachingEn);
  } else if (r === 4) {
    let finalDogMessage = "";
    if (score >= 80) {
      finalDogMessage = "Amazing! You truly love me!";
    } else if (score >= 60) {
      finalDogMessage = "Good job! I enjoyed your company.";
    } else if (score >= 40) {
      finalDogMessage = "We can be better friends next time!";
    } else {
      finalDogMessage = "I don't like you...";
    }

    typeWriter(dog_talk, finalDogMessage);
    typeWriter(
      talk,
      "Your final score is " + score + ". Thank you for playing."
    );

    // 마지막 멘트도 영어로 말하기
    speakDog(finalDogMessage);
  }
});

document.addEventListener("keydown", async (event) => {
  if (event.key === "Enter") {
    if (socket) {
      // 게임 시작
      if (talk.textContent.includes("start game.")) {
        socket.emit("startPersonaGeneration");
        typeWriter(talk, "Signal sent to server. Generating persona...");
      }
      // 인풋 시작
      else if (talk.textContent.includes("Round")) {
        socket.emit("inputStart");
        typeWriter(talk, "Talk and touch! When you finish, press Enter again.");
      }
      // 인풋 종료
      else if (talk.textContent.includes("Talk and touch!")) {
        dog_image.src = "assets/walk.gif";
        socket.emit("inputEnd");
        typeWriter(talk, "Puppy evaluating you...");
        dog_talk.classList.add("hidden");
      }
    } else {
      typeWriter(talk, "❌ Server Error");
      talk.style.backgroundColor = "red";
    }

    talk.style.color = "#ffffff";
    event.preventDefault();
  }
});

function createFeedbackEffect(targetElement, message) {
  const effect = document.createElement("div");
  const text = document.createElement("p");

  effect.classList.add("feedback-effect");
  effect.classList.add("active");
  text.textContent = message;

  if (message === "PAT") {
    effect.classList.add("pat");
  }

  effect.appendChild(text);
  targetElement.appendChild(effect);

  setTimeout(() => {
    effect.classList.remove("active");

    setTimeout(() => {
      effect.remove();
    }, 200);
  }, 400);
}

function handlePartClick(event) {
  const partId = event.currentTarget.id;
  const message = partId.toUpperCase();
  createFeedbackEffect(event.currentTarget, message);
}

head.addEventListener("click", handlePartClick);
back.addEventListener("click", handlePartClick);
hip.addEventListener("click", handlePartClick);

function typeWriter(element, text, delay = 10) {
  let i = 0;

  element.textContent = "";

  const intervalId = setInterval(() => {
    if (i < text.length) {
      element.textContent += text.charAt(i);
      i++;
    } else {
      clearInterval(intervalId);
    }
  }, delay);
}
