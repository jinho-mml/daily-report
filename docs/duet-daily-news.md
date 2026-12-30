# Duet daily-news 전달문 (2026-12-31 개편)

아래를 Claude Duet의 daily-news에 붙여넣는다.

---

뉴스 자료 Report(`jinho-mml/daily-report`, `main`)의 기준이 2026-12-31에 바뀌었습니다. 실행 방법은 그대로입니다. 매번 최신 `main`을 받은 뒤 `prompts/select.md`를 읽고 그대로 따라 주세요. 예전 지시문을 따로 적어 두었다면 저장소의 `prompts/select.md`로 바꿔 주세요.

- 그룹: `work`(회사, 이전 '나' 기준, 최대 25건), `family`(가족, 8~12건), `all`(종합, 회사와 가족의 합집합, 카카오톡 없음). `me` 그룹은 없어졌습니다.
- `picks`에는 `work`와 `family`만 씁니다. `family`는 `{"카테고리 id":[번호]}` 모양입니다.
- 가족 카테고리: `living` 경제·물가, `welfare` 생활·복지, `safety` 사회·안전, `policy` 정치·정책, `world` 국제, `science` 과학·건강.
- 가족은 치우침 없이 고릅니다. 여야·좌우의 주장과 공방, 의혹·수사, 선거 판세, 사설·칼럼, 판단이 갈리는 주제, 보수 성향이 강한 매체와 그런 논조의 기사는 뺍니다. 애매하면 뺍니다.
