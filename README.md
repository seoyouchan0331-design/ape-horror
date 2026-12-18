# Ape Horror (가제)

기획서: [GAME_SPEC.md](GAME_SPEC.md)

## 실행 방법 (PC)

PowerShell을 이 폴더에서 열고:

```powershell
npm.cmd install
```

```powershell
npm.cmd run dev
```

- PC 브라우저: http://localhost:5173
- iPad (같은 와이파이): 실행하면 터미널에 나오는 `Network:` 주소 (예: http://192.168.x.x:5173)
- 0단계 입력 테스트 화면: 주소 끝에 `?input-test` (예: http://localhost:5173/?input-test)

## 이동 튜닝

게임 화면 오른쪽 위 **⚙ 튜닝** 버튼 → 슬라이더로 값을 바꾸면 바로 적용되고 브라우저에 저장된다.
마음에 드는 값을 찾으면 패널 맨 아래 "바뀐 값"을 복사해서 Claude에게 보내면 기본값으로 반영한다.
값의 정의(기본값·범위)는 `src/config/movement.ts`.

## 폴더 구조

| 위치 | 내용 |
|---|---|
| `src/config/` | 튜닝 값 (터치 판정 시간·속도, 키 설정). 숫자는 여기서 바꾼다 |
| `src/input/` | 키보드·터치 입력 처리 |
| `src/game/` | 1단계 이동 프로토타입 (플레이어, 맵, 카메라, 손맛 연출, 튜닝 패널) |
| `src/inputTest.ts`, `src/scene/` | 0단계 입력 테스트 화면 |
| `src/main.ts` | 시작점 (주소에 따라 게임 / 입력 테스트 선택) |
| `reference/` | 아트 기준 이미지 |
