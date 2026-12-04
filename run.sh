#!/usr/bin/env bash
# ==============================================================================
# God's Eye View — 臺灣海域 3D 地球戰情室一鍵啟動腳本 (支援 Ctrl+C 自動關閉)
# ==============================================================================

set -e
# run_detached 的背景指令要能寫終端機；終端機若開了 tostop，不忽略會整組停住
trap '' SIGTTOU

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="${SCRIPT_DIR}/repo"
APP_URL="http://localhost:4173"
LOGS_PID=""
UP_PID=""

# 讓指令在自己的 process group 背景執行：終端機的 Ctrl+C／SIGHUP 只送到本腳本，
# 不會打斷執行中的 docker compose（只靠 trap '' 擋不住，docker 會自行接收訊號）
run_detached() {
  set -m
  "$@" </dev/null &
  DETACHED_PID=$!
  set +m
}

# 優雅清理函數：按下 Ctrl+C 或終止訊號時自動關閉 Docker
cleanup() {
  # 清理做到一半不可中斷：關閉終端機時可能連續收到訊號，echo 也會失敗
  trap '' SIGINT SIGTERM SIGHUP SIGPIPE
  set +e
  echo ""
  echo "=========================================================="
  echo " 🛑 偵測到中斷訊號 (Ctrl+C)，正在關閉戰情室容器..."
  if [ -n "$LOGS_PID" ]; then
    kill "$LOGS_PID" 2>/dev/null || true
  fi
  # 啟動指令還沒結束就 down 會漏掉正在建立的容器，先等它做完
  if [ -n "${UP_PID}" ]; then
    echo " ⏳ 等待啟動指令結束後再關閉（首次建置映像檔時可能需要數分鐘）..."
    wait "${UP_PID}" 2>/dev/null
  fi
  # -v 刪掉本輪的匿名 volume（/app/node_modules，下次啟動從 image 重建）。
  # compose.yaml 若新增要保留資料的具名 volume，這裡的 -v 必須拿掉。
  cd "${REPO_DIR}" && run_detached docker compose down -v >/dev/null 2>&1 && wait "${DETACHED_PID}"
  if [ $? -eq 0 ]; then
    echo " ✅ 戰情室 Docker 容器已安全停止，連接埠已完全釋放。"
    echo "=========================================================="
    exit 0
  fi
  echo " ⚠️ 容器停止失敗，請手動執行：cd \"${REPO_DIR}\" && docker compose down -v"
  echo "=========================================================="
  exit 1
}

# 註冊中斷訊號攔截器
trap cleanup SIGINT SIGTERM SIGHUP

echo "=========================================================="
echo " 👁️  正在啟動 God's Eye View 臺灣海域戰情台..."
echo "=========================================================="

# 1. 檢查 Docker 是否運行中，若未運行則智慧自動喚醒
if ! docker info >/dev/null 2>&1; then
  echo "🐳 偵測到 Docker 尚未啟動，正在為您自動開啟 Docker Desktop..."
  if [ "$(uname)" = "Darwin" ]; then
    open -a Docker >/dev/null 2>&1 || open /Applications/Docker.app >/dev/null 2>&1 || true
  elif command -v systemctl >/dev/null 2>&1; then
    sudo systemctl start docker >/dev/null 2>&1 || true
  fi

  echo -n "⏳ 等待 Docker 守護程序初始化就緒"
  DOCKER_RETRIES=40
  DOCKER_COUNT=0
  DOCKER_READY=false
  while [ $DOCKER_COUNT -lt $DOCKER_RETRIES ]; do
    if docker info >/dev/null 2>&1; then
      DOCKER_READY=true
      break
    fi
    sleep 2
    DOCKER_COUNT=$((DOCKER_COUNT + 1))
    printf "."
  done
  echo ""

  if [ "$DOCKER_READY" != true ]; then
    echo "❌ 啟動逾時：Docker Desktop 未能在預期時間內就緒。"
    echo "👉 請確認 Docker Desktop 應用程式狀態後，再重新執行 ./run.sh"
    exit 1
  fi
  echo "✅ Docker 引擎已順利就緒！"
fi

# 2. 進入 repo 目錄並以背景模式啟動容器
echo "📦 啟動 Docker 容器服務..."
cd "${REPO_DIR}"

# up -d 不會重建已存在的 image；套件清單變動時要自己重建，否則容器沿用舊的 node_modules。
# Dockerfile 本身的變動不在比對範圍。
IMAGE="$(docker compose config --images)"
if docker image inspect "${IMAGE}" >/dev/null 2>&1; then
  for f in package.json package-lock.json; do
    if ! docker run --rm --network none --entrypoint cat "${IMAGE}" "/app/${f}" 2>/dev/null | cmp -s - "${f}"; then
      echo "🔧 套件清單（${f}）與映像檔不同，重新建置映像檔..."
      if docker compose build; then
        # 殘留的舊容器會沿用舊的匿名 volume，連同 volume 移除讓 up 重新建立
        docker compose down -v >/dev/null 2>&1
      else
        echo "⚠️ 映像檔建置失敗，沿用舊的映像檔啟動（套件可能過期）。"
        echo "   排除問題後重新執行 ./run.sh，會再次嘗試建置。"
      fi
      break
    fi
  done
fi

run_detached docker compose up -d
UP_PID="${DETACHED_PID}"
wait "${UP_PID}"
UP_PID=""

# 3. 等待服務就緒
echo "⏳ 等待戰情台後端服務就緒 (${APP_URL})..."
MAX_RETRIES=20
COUNT=0
READY=false

while [ $COUNT -lt $MAX_RETRIES ]; do
  if curl -s -o /dev/null -w "%{http_code}" "${APP_URL}" | grep -q "200\|304"; then
    READY=true
    break
  fi
  sleep 1
  COUNT=$((COUNT + 1))
  printf "."
done
echo ""

if [ "$READY" = true ]; then
  echo "✅ 戰情台服務已健康就緒！"
  echo "🌐 自動開啟瀏覽器進入戰情室..."
  open "${APP_URL}"
else
  echo "⚠️ 服務啟動稍有延遲，請手動開啟瀏覽器造訪：${APP_URL}"
fi

echo ""
echo "=========================================================="
echo " 🚀 戰情室已啟動完成！"
echo " 👉 戰情室網址：   ${APP_URL}"
echo " 👉 系統操作手冊： file://${SCRIPT_DIR}/readme.html"
echo " 👉 架構白皮書：   file://${SCRIPT_DIR}/system-architecture.html"
echo "----------------------------------------------------------"
echo " 🟢 戰情室守護進程運行中..."
echo " 💡 提示：隨時按下 [Ctrl + C] 即可一鍵關閉戰情室並釋放資源"
echo "=========================================================="

# 4. 常駐等待並輸出日誌，按下 Ctrl+C 即由 trap 自動觸發 cleanup
cd "${REPO_DIR}"
docker compose logs -f &
LOGS_PID=$!
wait "$LOGS_PID" 2>/dev/null || true
cleanup
