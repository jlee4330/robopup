import sys
import json
from funasr import AutoModel

def main():
    if len(sys.argv) < 2:
        print("Usage: python emo2vec.py path_to_audio.wav")
        sys.exit(1)

    wav_path = sys.argv[1]

    # funasr에서 동작했던 모델 이름 사용
    model = AutoModel(
        model="iic/emotion2vec_plus_large",
        hub="hf",
    )

    rec_result = model.generate(
        wav_path,
        granularity="utterance",
        extract_embedding=False,
    )

    # 결과가 리스트일 수도 있고 딕셔너리일 수도 있으니 안전하게 처리
    if isinstance(rec_result, list):
        if not rec_result:
            print(json.dumps({"error": "empty_result"}, ensure_ascii=False))
            return
        out = rec_result[0]
    else:
        out = rec_result

    # Node 쪽에서 JSON.parse 할 수 있도록 마지막 줄에 JSON 한 줄만 출력
    print(json.dumps(out, ensure_ascii=False))

if __name__ == "__main__":
    main()
