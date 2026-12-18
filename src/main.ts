/**
 * 시작점.
 * - 기본: 1단계 이동 프로토타입
 * - 주소 뒤에 ?input-test 를 붙이면: 0단계 입력 테스트 화면
 */
if (new URLSearchParams(location.search).has('input-test')) {
  void import('./inputTest');
} else {
  void import('./game/game').then((m) => m.startGame(document.getElementById('app')!));
}
