# namchin-camera
여자친구의 사진을 가장 이쁘게 찍어줍니다.

사진, 영상, 실시간 후면 카메라를 보고 빛·거리·구도·포즈에서 가장 먼저 바꿀 것 하나를 알려 주는 웹앱입니다. `index.html` 하나로 돌아가고, 아이폰 사파리에서 링크로 엽니다.

- 분석은 폰 안에서만 합니다. 사진과 영상은 서버로 보내지 않습니다.
- 처음 열 때 분석 도구(MediaPipe Tasks Vision 1.3.0)와 모델 두 개를 공개 CDN에서 내려받습니다.

## 고치는 법

`src/`를 고친 다음 `python3 build.py`를 실행하면 `index.html`이 다시 만들어집니다. 안내 규칙과 기준 숫자는 모두 `src/engine.js`에 있고, 테스트는 `node --test src/engine.test.mjs`로 돌립니다.
