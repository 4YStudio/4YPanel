#!/usr/bin/env bash
# ============================================================
# 4YPanel Linux 一键安装脚本
# 仅支持 Linux (amd64 / arm64)
#
# 用法:
#   curl -fsSL https://4ystudio.github.io/4YPanel/install.sh | bash
#
# 功能:
#   1. 在当前目录创建 4YPanel 文件夹
#   2. 检测系统架构 (amd64 / arm64)
#   3. 测试 GitHub 直连与多个 GitHub 代理，选择可用且最快线路
#   4. 下载最新正式版面板程序到 ./4YPanel/4YPanel
#   5. 使用当前用户执行 chmod +x
#   6. 询问是否立即启动面板
#
# 注意: 本文件同时发布在 docs/install.sh（官网一键安装地址），修改后请同步。
# ============================================================

set -u

REPO="4YStudio/4YPanel"
INSTALL_DIR_NAME="4YPanel"
BIN_NAME="4YPanel"

# 以下环境变量仅用于镜像 / 自动化测试，可按需覆盖
API_URL="${PANEL_INSTALL_API_URL:-https://api.github.com/repos/${REPO}/releases/latest}"
LATEST_URL="${PANEL_INSTALL_LATEST_URL:-https://github.com/${REPO}/releases/latest}"
TEST_URL="${PANEL_INSTALL_TEST_URL:-https://raw.githubusercontent.com/${REPO}/main/package.json}"
DOWNLOAD_BASE="${PANEL_INSTALL_DOWNLOAD_BASE:-https://github.com/${REPO}/releases/download}"

if [ -t 1 ]; then
    C_RESET=$'\033[0m'
    C_BLUE=$'\033[1;34m'
    C_GREEN=$'\033[1;32m'
    C_YELLOW=$'\033[1;33m'
    C_RED=$'\033[1;31m'
    C_DIM=$'\033[2m'
else
    C_RESET=""
    C_BLUE=""
    C_GREEN=""
    C_YELLOW=""
    C_RED=""
    C_DIM=""
fi

say()    { printf '%s\n' "$*"; }
info()   { printf '  %s[INFO]%s %s\n' "$C_BLUE" "$C_RESET" "$*"; }
ok()     { printf '  %s[ OK ]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn()   { printf '  %s[WARN]%s %s\n' "$C_YELLOW" "$C_RESET" "$*"; }
fail()   { printf '\n  %s[ERROR]%s %s\n\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }

say ""
say "${C_BLUE}=============================================${C_RESET}"
say "${C_BLUE}  4YPanel Linux 一键安装脚本${C_RESET}"
say "${C_BLUE}=============================================${C_RESET}"
say ""

# ---------- 0. 系统与依赖检查 ----------
OS_NAME="$(uname -s 2>/dev/null || true)"
if [ "$OS_NAME" != "Linux" ]; then
    fail "本安装脚本仅支持 Linux 系统（当前系统: ${OS_NAME:-未知}）。"
fi

if command -v curl >/dev/null 2>&1; then
    HTTP_TOOL="curl"
elif command -v wget >/dev/null 2>&1; then
    HTTP_TOOL="wget"
else
    fail "未检测到 curl 或 wget，请先安装其中之一后重试。"
fi

if command -v mktemp >/dev/null 2>&1; then
    TMP_DIR="$(mktemp -d 2>/dev/null || mktemp -d -t 4ypanel-install.XXXXXX)"
else
    TMP_DIR="/tmp/4ypanel-install.$$"
    mkdir -p "$TMP_DIR"
fi
cleanup() {
    if [ -n "${TMP_DIR:-}" ] && [ -d "$TMP_DIR" ]; then
        rm -rf "$TMP_DIR"
    fi
}
trap cleanup EXIT
PROBE_FILE="$TMP_DIR/probes"

# ---------- 1. 系统架构检测 ----------
RAW_ARCH="$(uname -m 2>/dev/null || true)"
case "$RAW_ARCH" in
    x86_64|amd64)
        ARCH_LABEL="amd64"
        ARCH_ASSET="x64"
        ARCH_PATTERN="x64|amd64"
        ;;
    aarch64|arm64)
        ARCH_LABEL="arm64"
        ARCH_ASSET="arm64"
        ARCH_PATTERN="arm64|aarch64"
        ;;
    *)
        fail "不支持的 CPU 架构: ${RAW_ARCH:-未知}。本脚本仅支持 Linux amd64 与 arm64。"
        ;;
esac

say "${C_BLUE}[1/5] 系统环境${C_RESET}"
ok "操作系统: Linux"
ok "系统架构: ${ARCH_LABEL} (${RAW_ARCH})，对应发布包 linux-${ARCH_ASSET}"
ok "网络工具: ${HTTP_TOOL}"

# ---------- HTTP 辅助函数 ----------
fetch_stdout() {
    local url="$1"
    local timeout="${2:-10}"
    if [ "$HTTP_TOOL" = "curl" ]; then
        curl -fsSL --connect-timeout 5 --max-time "$timeout" "$url" 2>/dev/null
    else
        wget -q -T "$timeout" --tries=1 -O - "$url" 2>/dev/null
    fi
}

fetch_file() {
    local url="$1"
    local out="$2"
    local timeout="${3:-1800}"
    if [ "$HTTP_TOOL" = "curl" ]; then
        local opts=(-fL --connect-timeout 10 --max-time "$timeout" -o "$out")
        if [ -t 2 ]; then
            opts+=(--progress-bar)
        else
            opts+=(-sS)
        fi
        curl "${opts[@]}" "$url"
    else
        wget -T 30 --tries=2 -O "$out" "$url"
    fi
}

now_ms() {
    local t
    t="$(date +%s%N 2>/dev/null || true)"
    if [[ "$t" =~ ^[0-9]+$ ]]; then
        printf '%s' "$((t / 1000000))"
    else
        printf '%s' "$(( $(date +%s) * 1000 ))"
    fi
}

# ---------- 2. 测试并选择 GitHub 代理线路 ----------
say ""
say "${C_BLUE}[2/5] 测试网络环境并选择 GitHub 代理...${C_RESET}"

if [ -n "${PANEL_INSTALL_PROXY_LIST:-}" ]; then
    IFS=',' read -r -a PROXIES <<< "$PANEL_INSTALL_PROXY_LIST"
else
    PROXIES=(
        ""
        "https://ghfast.top/"
        "https://hk.gh-proxy.org/"
        "https://ghproxy.net/"
        "https://gh.ddlc.top/"
        "https://hub.gitmirror.com/"
        "https://mirror.ghproxy.com/"
    )
fi

if [ -n "${PANEL_INSTALL_PROXY:-}" ]; then
    PROXIES=("${PANEL_INSTALL_PROXY}" "${PROXIES[@]}")
fi

: > "$PROBE_FILE"
for prefix in "${PROXIES[@]}"; do
    if [ -n "$prefix" ]; then
        prefix="${prefix%/}/"
    fi

    start_ms="$(now_ms)"
    body="$(fetch_stdout "${prefix}${TEST_URL}" 8)" || body=""
    end_ms="$(now_ms)"
    elapsed_ms=$((end_ms - start_ms))
    [ "$elapsed_ms" -lt 0 ] && elapsed_ms=0

    route_name="${prefix:-GitHub 直连}"
    if [ -n "$body" ] && printf '%s' "$body" | grep -q '"name"'; then
        printf '%s|%s\n' "$elapsed_ms" "$prefix" >> "$PROBE_FILE"
        printf '  %s[ OK ]%s %-48s %sms\n' "$C_GREEN" "$C_RESET" "$route_name" "$elapsed_ms"
    else
        printf '  %s[ -- ]%s %-48s 不可用\n' "$C_DIM" "$C_RESET" "$route_name"
    fi
done

if [ ! -s "$PROBE_FILE" ]; then
    fail "所有 GitHub 直连与代理线路均不可用。请检查服务器网络、DNS 或稍后重试。"
fi

sort -t '|' -k 1,1n -o "$PROBE_FILE" "$PROBE_FILE"
SORTED_PROXIES=()
while IFS='|' read -r _ms prefix; do
    SORTED_PROXIES+=("$prefix")
done < "$PROBE_FILE"

SELECTED_PROXY="${SORTED_PROXIES[0]:-}"
ok "已选择最优线路: ${SELECTED_PROXY:-GitHub 直连}"

# 构建下载候选线路列表（如果直连未通过测速则附加在末尾兜底）
DOWNLOAD_CANDIDATES=("${SORTED_PROXIES[@]}")
_has_direct=0
for p in "${DOWNLOAD_CANDIDATES[@]}"; do
    [ -z "$p" ] && _has_direct=1
done
if [ "$_has_direct" = "0" ]; then
    DOWNLOAD_CANDIDATES+=("")
fi

# ---------- 3. 解析最新版本与下载地址 ----------
say ""
say "${C_BLUE}[3/5] 获取最新版本信息...${C_RESET}"

RELEASE_TAG=""
DOWNLOAD_URL=""
API_JSON=""

for p in "${DOWNLOAD_CANDIDATES[@]}"; do
    API_JSON="$(fetch_stdout "${p}${API_URL}" 12)" || API_JSON=""
    if [ -n "$API_JSON" ] && printf '%s' "$API_JSON" | grep -q '"tag_name"'; then
        break
    fi
    API_JSON=""
done

if [ -n "$API_JSON" ]; then
    RELEASE_TAG="$(printf '%s' "$API_JSON" \
        | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"' \
        | head -n 1 \
        | sed -E 's/^.*"([^"]*)"$/\1/')"
    DOWNLOAD_URL="$(printf '%s' "$API_JSON" \
        | grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*"' \
        | sed -E 's/^.*"(https?:[^"]*)"$/\1/' \
        | grep -Ei "4YPanel-[^\"/]*linux-(${ARCH_PATTERN})" \
        | head -n 1 || true)"
fi

# API 不可用或未匹配到资产时，通过 releases/latest 重定向解析 tag 并拼接下载地址
if [ -z "$DOWNLOAD_URL" ]; then
    for p in "${DOWNLOAD_CANDIDATES[@]}"; do
        effective=""
        if [ "$HTTP_TOOL" = "curl" ]; then
            effective="$(curl -sS -o /dev/null -w '%{redirect_url}' --connect-timeout 8 --max-time 15 "${p}${LATEST_URL}" 2>/dev/null || true)"
            if [ -z "$effective" ]; then
                effective="$(curl -sSL -o /dev/null -w '%{url_effective}' --connect-timeout 8 --max-time 20 "${p}${LATEST_URL}" 2>/dev/null || true)"
            fi
        else
            effective="$(wget -S --spider --max-redirect=0 -T 12 "${p}${LATEST_URL}" 2>&1 \
                | awk 'tolower($1)=="location:"{loc=$2} END{print loc}' | tr -d '\r' || true)"
        fi

        tag_candidate=""
        case "$effective" in
            *"/releases/tag/"*)
                tag_candidate="${effective#*"/releases/tag/"}"
                tag_candidate="${tag_candidate%%[?#]*}"
                tag_candidate="${tag_candidate%%/*}"
                ;;
        esac

        # 某些代理会直接返回 releases/latest 页面而非 302，从页面中提取最新 tag
        if [ -z "$tag_candidate" ]; then
            release_page="$(fetch_stdout "${p}${LATEST_URL}" 20)" || release_page=""
            if [ -n "$release_page" ]; then
                tag_candidate="$(printf '%s' "$release_page" \
                    | grep -oE '/releases/tag/[^"/?#]+' \
                    | head -n 1 \
                    | sed -E 's#^.*/releases/tag/##' || true)"
            fi
        fi

        case "$tag_candidate" in
            v[0-9]*|V[0-9]*|[0-9]*) ;;
            *) continue ;;
        esac

        compact_version="$(printf '%s' "$tag_candidate" | sed 's/^[vV]//' | tr -d '.')"
        asset_name="4YPanel-${compact_version}-linux-${ARCH_ASSET}"
        RELEASE_TAG="$tag_candidate"
        DOWNLOAD_URL="${DOWNLOAD_BASE}/${tag_candidate}/${asset_name}"
        break
    done
fi

if [ -z "$DOWNLOAD_URL" ]; then
    fail "无法获取最新版本下载地址，请检查网络连接后重试。"
fi

ok "最新版本: ${RELEASE_TAG:-latest}"
ok "目标文件: $(basename "$DOWNLOAD_URL")"

# ---------- 4. 创建目录并下载 ----------
say ""
say "${C_BLUE}[4/5] 下载面板到当前目录...${C_RESET}"

CURRENT_DIR="$(pwd)"
INSTALL_DIR="${CURRENT_DIR}/${INSTALL_DIR_NAME}"
TARGET="${INSTALL_DIR}/${BIN_NAME}"

if [ -e "$INSTALL_DIR" ] && [ ! -d "$INSTALL_DIR" ]; then
    fail "当前目录下已存在同名文件 ${INSTALL_DIR_NAME}，无法创建安装目录。"
fi

mkdir -p "$INSTALL_DIR" || fail "无法创建目录 ${INSTALL_DIR}，请检查当前目录写入权限。"
[ -w "$INSTALL_DIR" ] || fail "安装目录 ${INSTALL_DIR} 没有写入权限。"

if [ -f "$TARGET" ]; then
    warn "检测到已安装的 ${INSTALL_DIR_NAME}，将更新可执行文件并保留 data/instances 等数据。"
fi

TMP_DL="${INSTALL_DIR}/.${BIN_NAME}.download.$$"
DOWNLOAD_OK=0
USED_ROUTE=""

for p in "${DOWNLOAD_CANDIDATES[@]}"; do
    route_name="${p:-GitHub 直连}"
    download_url="${p}${DOWNLOAD_URL}"
    info "尝试下载线路: ${route_name}"
    rm -f "$TMP_DL"

    if ! fetch_file "$download_url" "$TMP_DL" 1800; then
        warn "线路不可用或下载中断，尝试下一条线路..."
        continue
    fi

    if [ ! -s "$TMP_DL" ]; then
        warn "下载结果为空，尝试下一条线路..."
        continue
    fi

    magic="$(head -c 4 "$TMP_DL" 2>/dev/null | od -An -tx1 2>/dev/null | tr -d ' \n')"
    if [ "$magic" != "7f454c46" ]; then
        warn "下载内容不是有效的 Linux 可执行文件，尝试下一条线路..."
        continue
    fi

    DOWNLOAD_OK=1
    USED_ROUTE="$route_name"
    break
done

if [ "$DOWNLOAD_OK" != "1" ]; then
    rm -f "$TMP_DL"
    fail "面板下载失败，所有可用线路均未成功。请检查网络后重新运行安装命令。"
fi

mv -f "$TMP_DL" "$TARGET" || fail "无法写入可执行文件 ${TARGET}。"
chmod +x "$TARGET" || fail "无法为 ${TARGET} 添加可执行权限。"

ok "下载完成（线路: ${USED_ROUTE}）"
ok "已保存到: ${TARGET}"
ok "已执行 chmod +x（当前用户: $(id -un 2>/dev/null || printf '%s' "${USER:-unknown}")）"

# ---------- 5. 询问是否启动 ----------
say ""
say "${C_BLUE}[5/5] 安装完成${C_RESET}"

prompt_and_decide() {
    local prompt="$1"
    local answer=""
    if [ -t 0 ]; then
        read -r -p "$prompt" answer || answer=""
    elif (exec < /dev/tty) 2>/dev/null; then
        printf '%s' "$prompt" > /dev/tty 2>/dev/null
        IFS= read -r answer < /dev/tty 2>/dev/null || answer=""
    else
        answer=""
    fi
    case "$answer" in
        y|Y|yes|YES|Yes) return 0 ;;
        *) return 1 ;;
    esac
}

if prompt_and_decide "是否现在直接启动 4YPanel 面板？[y/N]: "; then
    say ""
    say "正在启动 4YPanel 面板..."
    (
        cd "$INSTALL_DIR" || exit 1
        "./${BIN_NAME}" start
    )
    START_RC=$?
    if [ "$START_RC" != "0" ]; then
        fail "面板启动失败（退出码 ${START_RC}）。可稍后手动运行: cd \"${INSTALL_DIR}\" && ./${BIN_NAME} start"
    fi
    say ""
    ok "4YPanel 已启动！"
    say "  访问地址: http://localhost:3000"
    say "  停止面板: cd \"${INSTALL_DIR}\" && ./${BIN_NAME} stop"
    say "  重启面板: cd \"${INSTALL_DIR}\" && ./${BIN_NAME} restart"
else
    say ""
    say "已跳过立即启动。稍后可执行以下命令启动面板:"
    say "  cd \"${INSTALL_DIR}\" && ./${BIN_NAME} start"
fi
say ""
