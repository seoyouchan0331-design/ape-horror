# 캐릭터 모델 (Blender)

`make_models.py`가 유인원(`ape.glb`)과 몬스터(`monster.glb`)를 만들어서 `public/models/`에 저장합니다.
**지금 게임은 이 모델을 쓰지 않습니다** (사용자 결정: 유인원·몬스터 모두 게임 코드의 원래 상자 모양이 더 나음).
나중에 다시 쓰고 싶으면 참고용으로 남겨 둠.

## 직접 고치는 방법

1. Blender(무료, 4.x)를 설치하고 엽니다.
2. 위쪽 **Scripting** 탭 → **Open** → `make_models.py` 선택 → ▶ **Run Script**.
   유인원(왼쪽)과 몬스터(오른쪽)가 만들어집니다.
3. **Layout** 탭에서 마음대로 모양을 고칩니다.
   - 부품 **이름은 바꾸지 마세요**: 유인원 `torso, head, armL, armR, legL, legR, arm, hand` / 몬스터 `body, arm, hand`
   - 부품의 **자리(위치)는 게임이 무시**합니다. 모양·회전·크기만 반영돼요.
4. 스크립트 맨 위의 `MODE = "build"`를 `MODE = "export"`로 바꾸고 다시 Run → `ape.glb`, `monster.glb` 저장.
   (스크립트를 안 쓰고 직접 저장해도 됨: File → Export → glTF 2.0 (.glb), "+Y Up" 켬, 유인원/몬스터 묶음 따로)
5. GitHub 저장소 웹페이지 → `public/models` 폴더 → **Add file → Upload files** 로 두 파일을 올리면
   자동 배포 후 게임에 반영됩니다.
