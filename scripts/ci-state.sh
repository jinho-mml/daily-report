#!/usr/bin/env bash
# GitHub Actions 전용: 실행 사이에 남겨야 하는 파일을 저장소의 별도 브랜치에 보관한다.
# main 브랜치와 GitHub Pages에는 영향이 없고, 브랜치는 매번 커밋 하나로 새로 쓴다(기록이 쌓이지 않음).
#   bash scripts/ci-state.sh load <브랜치> <폴더>   브랜치 내용을 폴더에 풀기 (브랜치가 없으면 빈 채로 시작)
#   bash scripts/ci-state.sh save <브랜치> <폴더>   폴더 내용을 브랜치에 저장
set -euo pipefail
mode=$1 branch=$2 dir=$3
mkdir -p "$dir"
case "$mode" in
  load)
    if git fetch -q --depth=1 origin "refs/heads/$branch" 2>/dev/null; then
      git archive FETCH_HEAD | tar -x -C "$dir"
      echo "상태 불러옴: $branch → $dir"
    else
      echo "상태 브랜치 $branch 가 아직 없습니다. 처음 실행으로 봅니다."
    fi ;;
  save)
    tmp=$(mktemp -d)
    cp -a "$dir"/. "$tmp"/
    git -C "$tmp" init -q -b "$branch"
    git -C "$tmp" add -A
    git -C "$tmp" -c user.name='github-actions[bot]' -c user.email='41898283+github-actions[bot]@users.noreply.github.com' \
      commit -q --allow-empty -m "state: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    # 인증은 actions/checkout이 이 저장소에 넣어 둔 설정을 그대로 쓴다
    git fetch -q "$tmp" "$branch"
    git push -q -f origin "FETCH_HEAD:refs/heads/$branch"
    rm -rf "$tmp"
    echo "상태 저장: $dir → $branch" ;;
  *) echo "사용법: bash scripts/ci-state.sh load|save <브랜치> <폴더>"; exit 1 ;;
esac
