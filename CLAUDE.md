# 작업 안내 (Claude용)

- 사용자는 **개발 초보, 한국어 사용자**. 항상 쉬운 한국어로, 한 단계씩 설명하고, 각 단계가 끝나면 테스트 방법을 알려 줄 것. 모르는 건 사용자에게 물어볼 것.
- 기획서는 `GAME_SPEC.md`. [확정] 항목은 마음대로 바꾸지 않기, [가설] 값은 튜닝 설정값(`src/config/movement.ts`, 게임 안 ⚙ 튜닝 패널)으로, [미정]은 구현 전에 사용자에게 묻기. 원작의 이름·로고·캐릭터·맵·소리는 베끼지 않기.
- 진행 상황과 다음 할 일은 `GAME_SPEC.md` 12장 끝의 메모("순서 변경", "6단계 진행 메모", "7단계 진행 메모")에 있음. 6단계(혼자 AI 상대 술래 모드, `src/game/round.ts`) 1차 완성. 지금은 **7단계: 맵·사운드·UI** — 술래 맵(`src/game/facility.ts`, 백룸 스타일 2층 + AI 길찾기) 완료, 사운드·화면 효과(`src/game/ambience.ts`) · UI(픽셀 글꼴, 시작·결과 화면) 1차 완료, 잔혹 효과(`src/game/gore.ts`, 기획서 6.6) 완료, 캐릭터는 원래 상자 모양 유지. **8단계(맵 강화 + 몬스터 추가)**: A 몬스터 4종 (`src/game/monsters.ts`, `abilities.ts`) 2차 완료, C 새 맵 "물에 잠긴 수영장" (`src/game/poolrooms.ts`, 맵 공용 도구 `facility.ts`) 1차 완료, 새 맵 "거인의 집" (`src/game/gianthouse.ts`, 사냥 시간 1.5배) 1차 완료, B 맵 장치 (`src/game/devices.ts`: 철문·유리·정전) 완료, 키 설정 화면 (`src/game/keySettings.ts`), 탈출 모드 (`src/game/escape.ts`, 열쇠 모아 출구로) 1차 완료. 다음: 멀티 (12장 끝 "멀티 계획" — TURN 가입 등 사용자 답 기다림) (12장 끝 "8단계 기획 초안"·"A 2차"·"C 진행").
- 기술: TypeScript + Vite + Three.js + Rapier(`@dimforge/rapier3d-compat`). `npm run dev`, 타입 검사 `npx tsc --noEmit`, 빌드 `npm run build`.
- 폰 조작: 주소 `?mobile` → 화면 버튼 (`src/input/mobileControls.ts`, 가짜 키 입력으로 키보드와 같은 처리).
- 조작: Q/E 팔로 밀기(바라보는 방향으로 달림), 터치/마우스로 손, R 무기, T 무기 종류. 무기는 손가락 직접 조종, 세게 휘두르면 한방.
- 모든 것은 무료로 (사용자 결정): 멀티는 서버 없는 P2P(`trystero`, `src/net/multiplayer.ts`, 보류 중), 호스팅은 GitHub Pages (https://seoyouchan0331-design.github.io/ape-horror/, `main`에 올라가면 자동 배포 — 사용자 결정: 수정할 때마다 `main`에도 올림).
- 커밋 메시지는 한국어로 "N단계: …" 형식.
