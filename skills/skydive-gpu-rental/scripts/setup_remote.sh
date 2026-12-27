#!/usr/bin/env bash
# Runs on the rented machine as root (Ubuntu 24.04, CUDA 13.4 devel image). Safe to run again: finished parts are skipped.
#   setup_remote.sh check | install | start | selftest
set -euo pipefail
W=/root/skydive; mkdir -p "$W/logs" "$W/models"; cd "$W"
NINFER=65b8b20dc957c387d83855c94162e93476840155
CUA=bba0ce4593de616bc4b44231046a24102bcc8a03
MODEL=qwen4_35b_a3b.ninfer
SHA=7bc003cc38e087cd948caba1e297236577c14c076fbd853503aee3589530c072

check() {
  nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
  local ram shm disk; ram=$(awk '/MemAvailable/{print int($2/1048576)}' /proc/meminfo); shm=$(df -m /dev/shm | awk 'NR==2{print $4}'); disk=$(df -BG "$W" | awk 'NR==2{print int($4)}')
  echo "free: RAM ${ram} GB, /dev/shm ${shm} MB, disk ${disk} GB"
  nvidia-smi --query-gpu=name --format=csv,noheader | grep -q '5090' || { echo 'STOP: not an RTX 5090'; exit 1; }
  (( ram >= 24 )) || { echo 'STOP: less than 24 GB of free RAM'; exit 1; }
  (( shm >= 512 )) || { echo 'STOP: /dev/shm is too small for the screenshots'; exit 1; }
  [[ -s "models/$MODEL" ]] || (( disk >= 60 )) || { echo 'STOP: less than 60 GB of free disk'; exit 1; }
}
at() { [[ -d "$2/.git" ]] || git clone -q "$1" "$2"; git -C "$2" checkout -q "$3"; }
packages() {
  export DEBIAN_FRONTEND=noninteractive; apt-get update -qq
  apt-get install -y -qq git curl aria2 cmake ninja-build g++ pkg-config python3.12-venv libjpeg-dev libavformat-dev libavcodec-dev libavutil-dev libswscale-dev \
    libhwloc-dev liburing-dev libcurl4-openssl-dev xvfb openbox xterm
}
weights() {
  [[ -e models/.checked ]] && return
  aria2c -q -c -x 8 -s 8 -d models -o "$MODEL" "https://huggingface.co/neroued/Qwen4-35B-A3B-NInfer/resolve/main/$MODEL"
  echo "$SHA  models/$MODEL" | sha256sum -c - && touch models/.checked
}
engine() { at https://github.com/enie123/ninfer.git ninfer "$NINFER"; (cd ninfer && cmake --preset rtx5090-release && cmake --build build/rtx5090-release -j "$(nproc)"); }
live() {
  command -v cargo >/dev/null || [[ -x /root/.cargo/bin/cargo ]] || curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  export PATH="/root/.cargo/bin:$PATH"; at https://github.com/Pranjal2041/FlashCUA.git FlashCUA "$CUA"; (cd FlashCUA && live/local.sh setup)
}

install() {
  check; packages > logs/packages.log 2>&1 || { tail -20 logs/packages.log; exit 1; }
  # Download and the two builds do not depend on each other.
  weights > logs/weights.log 2>&1 & local a=$!; engine > logs/engine.log 2>&1 & local b=$!; live > logs/live.log 2>&1 & local c=$!; local bad=0
  wait $a || { echo 'FAILED: weights'; tail -15 logs/weights.log; bad=1; }
  wait $b || { echo 'FAILED: engine'; tail -30 logs/engine.log; bad=1; }
  wait $c || { echo 'FAILED: live'; tail -30 logs/live.log; bad=1; }
  (( bad == 0 )) && echo INSTALLED; return $bad
}
up() { curl -sf -m 3 http://127.0.0.1:8000/v1/models >/dev/null; }
start() {
  up || { nohup ninfer/build/rtx5090-release/apps/ninfer-serve "models/$MODEL" --host 127.0.0.1 --port 8000 --model-id qwen4-35b-a3b --vision --spec dflash2 --draft-tokens 7 \
    --max-context 131072 --kv-dtype k8v4 > logs/ninfer.log 2>&1 & echo $! > ninfer.pid; }
  for _ in $(seq 150); do up && break; kill -0 "$(cat ninfer.pid)" 2>/dev/null || { tail -30 logs/ninfer.log; exit 1; }; sleep 2; done; up || { echo 'model server not ready after 5 minutes'; exit 1; }
  # Only the live port is public, and it asks for a key. The model server stays on this machine.
  if ! { [[ -s live.pid ]] && kill -0 "$(cat live.pid)" 2>/dev/null; }; then rm -f FlashCUA/live/.run/endpoint; (cd FlashCUA && LIVE_BIND=0.0.0.0 nohup live/local.sh > ../logs/server.log 2>&1 & echo $! > live.pid); fi
  for _ in $(seq 60); do [[ -s FlashCUA/live/.run/endpoint ]] && { echo READY; return; }; sleep 1; done; tail -30 logs/server.log; exit 1
}
selftest() { cd FlashCUA; .venv/bin/python tools/check_ninfer.py; }
case "${1:-}" in check|install|start|selftest) "$1" ;; *) echo 'check | install | start | selftest'; exit 2 ;; esac
